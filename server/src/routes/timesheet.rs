//! Pointage des heures de travail.
//!
//! Une journée par utilisateur et par date, en deux demi-journées (matin,
//! après-midi) avec leurs horaires et les travaux effectués. Seuls les
//! utilisateurs listés dans `TIMESHEET_USERS` (tous si la liste est vide) ont
//! un pointage. Tout utilisateur connecté peut consulter, exporter (export
//! Excel au format de la feuille d'heures), saisir, modifier et supprimer
//! leurs journées.
//!
//! Une demi-journée cochée « x2 » compte double dans les totaux (horaires
//! inchangés).
//!
//! L'après-midi peut se terminer après minuit (moisson, labour de nuit) : une
//! heure de fin antérieure au début, jusqu'à 6 h, compte pour le lendemain.
//!
//! Chaque création, modification ou suppression est inscrite dans
//! `timesheet_history` (auteur, heure, journée avant/après), dans la même
//! transaction que le changement : `GET /api/timesheet/history`.

use std::collections::HashMap;

use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use chrono::{NaiveDate, NaiveDateTime, NaiveTime, Timelike, Utc};
use rust_xlsxwriter::{Format, FormatAlign, FormatBorder, Formula, Workbook, XlsxError};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{MySql, Transaction};

use super::require_user;
use crate::middleware::{fail, json_response, query_values, read_body};
use crate::state::AppState;

pub const XLSX_CONTENT_TYPE: &str =
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/// Longueur maximale d'un descriptif de travaux (caractères).
const MAX_TASKS_LEN: usize = 1000;

/// Dernière heure de fin acceptée pour un après-midi qui passe minuit.
const OVERNIGHT_MAX_END_SECS: u32 = 6 * 3600;

// ── Modèle ────────────────────────────────────────────────────────────────

/// Demi-journée travaillée. Une fin antérieure au début (après-midi
/// seulement, validé à la saisie) tombe le lendemain. `double` : heures
/// comptées deux fois (case « x2 »).
#[derive(Debug, Clone, PartialEq)]
pub struct HalfDay {
    pub start: NaiveTime,
    pub end: NaiveTime,
    pub tasks: Option<String>,
    pub double: bool,
}

impl HalfDay {
    /// Heures comptées : la durée, doublée si la case « x2 » est cochée.
    fn counted_minutes(&self) -> i64 {
        self.minutes() * if self.double { 2 } else { 1 }
    }

    /// Durée entre le début et la fin.
    fn minutes(&self) -> i64 {
        let minutes = (self.end - self.start).num_minutes();
        if minutes < 0 {
            minutes + 24 * 60
        } else {
            minutes
        }
    }
}

/// Journée validée, prête à être enregistrée.
#[derive(Debug, Clone, PartialEq)]
pub struct Day {
    pub date: NaiveDate,
    pub morning: Option<HalfDay>,
    pub afternoon: Option<HalfDay>,
}

#[derive(sqlx::FromRow)]
struct EntryRow {
    id: i32,
    user_id: String,
    date: NaiveDate,
    morning_start: Option<NaiveTime>,
    morning_end: Option<NaiveTime>,
    morning_tasks: Option<String>,
    morning_double: bool,
    afternoon_start: Option<NaiveTime>,
    afternoon_end: Option<NaiveTime>,
    afternoon_tasks: Option<String>,
    afternoon_double: bool,
}

const ENTRY_COLUMNS: &str = "id, user_id, date, morning_start, morning_end, morning_tasks, \
     morning_double, afternoon_start, afternoon_end, afternoon_tasks, afternoon_double";

fn half_day(
    start: Option<NaiveTime>,
    end: Option<NaiveTime>,
    tasks: &Option<String>,
    double: bool,
) -> Option<HalfDay> {
    Some(HalfDay {
        start: start?,
        end: end?,
        tasks: tasks.clone(),
        double,
    })
}

impl EntryRow {
    fn morning(&self) -> Option<HalfDay> {
        half_day(
            self.morning_start,
            self.morning_end,
            &self.morning_tasks,
            self.morning_double,
        )
    }

    fn afternoon(&self) -> Option<HalfDay> {
        half_day(
            self.afternoon_start,
            self.afternoon_end,
            &self.afternoon_tasks,
            self.afternoon_double,
        )
    }

    fn to_json(&self) -> Value {
        let time = |t: Option<NaiveTime>| t.map(|t| t.format("%H:%M").to_string());
        json!({
            "id": self.id,
            "user_id": self.user_id,
            "date": self.date.format("%Y-%m-%d").to_string(),
            "morning_start": time(self.morning_start),
            "morning_end": time(self.morning_end),
            "morning_tasks": self.morning_tasks,
            "morning_double": self.morning_double,
            "afternoon_start": time(self.afternoon_start),
            "afternoon_end": time(self.afternoon_end),
            "afternoon_tasks": self.afternoon_tasks,
            "afternoon_double": self.afternoon_double,
        })
    }
}

// ── Validation ────────────────────────────────────────────────────────────

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct EntryInput {
    /// Compte dont c'est la journée (création seulement) ; par défaut le
    /// compte connecté.
    pub user_id: Option<String>,
    pub date: Option<String>,
    pub morning_start: Option<String>,
    pub morning_end: Option<String>,
    pub morning_tasks: Option<String>,
    pub morning_double: bool,
    pub afternoon_start: Option<String>,
    pub afternoon_end: Option<String>,
    pub afternoon_tasks: Option<String>,
    pub afternoon_double: bool,
}

fn non_empty(value: &Option<String>) -> Option<&str> {
    value.as_deref().map(str::trim).filter(|v| !v.is_empty())
}

/// `HH:MM` (ou `HH:MM:SS`, envoyé par certains navigateurs).
fn parse_time(value: &str) -> Option<NaiveTime> {
    NaiveTime::parse_from_str(value, "%H:%M")
        .or_else(|_| NaiveTime::parse_from_str(value, "%H:%M:%S"))
        .ok()
        .map(|t| t.with_second(0).unwrap_or(t))
}

fn validate_half(
    label: &str,
    start: &Option<String>,
    end: &Option<String>,
    tasks: &Option<String>,
    double: bool,
    overnight: bool,
) -> Result<Option<HalfDay>, String> {
    let tasks = non_empty(tasks).map(str::to_string);
    if tasks
        .as_ref()
        .is_some_and(|t| t.chars().count() > MAX_TASKS_LEN)
    {
        return Err(format!(
            "{label} : travaux limités à {MAX_TASKS_LEN} caractères"
        ));
    }
    let parse = |value: &Option<String>| -> Result<Option<NaiveTime>, String> {
        non_empty(value)
            .map(|v| parse_time(v).ok_or_else(|| format!("{label} : heure invalide « {v} »")))
            .transpose()
    };
    match (parse(start)?, parse(end)?) {
        (None, None) if tasks.is_some() || double => {
            Err(format!("{label} : indiquez les heures de début et de fin"))
        }
        (None, None) => Ok(None),
        (Some(start), Some(end))
            if end > start
                || (overnight
                    && end < start
                    && end.num_seconds_from_midnight() <= OVERNIGHT_MAX_END_SECS) =>
        {
            Ok(Some(HalfDay {
                start,
                end,
                tasks,
                double,
            }))
        }
        (Some(_), Some(_)) if overnight => Err(format!(
            "{label} : l'heure de fin doit être après l'heure de début (ou au plus tard 6:00 le lendemain)"
        )),
        (Some(_), Some(_)) => Err(format!(
            "{label} : l'heure de fin doit être après l'heure de début"
        )),
        _ => Err(format!("{label} : indiquez les heures de début et de fin")),
    }
}

pub fn validate(input: &EntryInput) -> Result<Day, String> {
    let date = non_empty(&input.date)
        .and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
        .ok_or_else(|| "Date invalide".to_string())?;
    let morning = validate_half(
        "Matin",
        &input.morning_start,
        &input.morning_end,
        &input.morning_tasks,
        input.morning_double,
        false,
    )?;
    let afternoon = validate_half(
        "Après-midi",
        &input.afternoon_start,
        &input.afternoon_end,
        &input.afternoon_tasks,
        input.afternoon_double,
        true,
    )?;
    if morning.is_none() && afternoon.is_none() {
        return Err("Renseignez au moins une demi-journée".into());
    }
    if let (Some(m), Some(a)) = (&morning, &afternoon)
        && m.end > a.start
    {
        return Err("Les horaires du matin et de l'après-midi se chevauchent".into());
    }
    Ok(Day {
        date,
        morning,
        afternoon,
    })
}

/// Lit et valide le corps JSON d'une journée (400 avec message sinon) ;
/// renvoie aussi le compte visé (`user_id`) s'il est indiqué.
async fn read_day(headers: &HeaderMap, body: Body) -> Result<(Day, Option<String>), Response> {
    let body = read_body(headers, body).await?;
    let input: EntryInput = serde_json::from_value(body)
        .map_err(|_| fail(StatusCode::BAD_REQUEST, "Données invalides"))?;
    let day = validate(&input).map_err(|msg| fail(StatusCode::BAD_REQUEST, &msg))?;
    Ok((day, non_empty(&input.user_id).map(str::to_string)))
}

// ── Paramètres de consultation ────────────────────────────────────────────

struct Query {
    user_id: String,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
}

fn single(uri: &Uri, name: &str) -> Option<String> {
    query_values(uri.query(), name)
        .into_iter()
        .next()
        .filter(|v| !v.is_empty())
}

/// `?user=<id>&from=AAAA-MM-JJ&to=AAAA-MM-JJ` ; utilisateur connecté par défaut.
fn parse_query(uri: &Uri, me: &str) -> Result<Query, Response> {
    let date = |name: &str| -> Result<Option<NaiveDate>, Response> {
        single(uri, name)
            .map(|v| {
                NaiveDate::parse_from_str(&v, "%Y-%m-%d")
                    .map_err(|_| fail(StatusCode::BAD_REQUEST, "Période invalide"))
            })
            .transpose()
    };
    Ok(Query {
        user_id: single(uri, "user").unwrap_or_else(|| me.to_string()),
        from: date("from")?,
        to: date("to")?,
    })
}

async fn fetch_entries(state: &AppState, q: &Query) -> Result<Vec<EntryRow>, sqlx::Error> {
    sqlx::query_as::<_, EntryRow>(sqlx::AssertSqlSafe(format!(
        "SELECT {ENTRY_COLUMNS} FROM timesheet_entries
         WHERE user_id = ? AND (? IS NULL OR date >= ?) AND (? IS NULL OR date <= ?)
         ORDER BY date ASC"
    )))
    .bind(&q.user_id)
    .bind(q.from)
    .bind(q.from)
    .bind(q.to)
    .bind(q.to)
    .fetch_all(&state.pool)
    .await
}

/// Nom affiché : `displayUsername`, sinon `username`, sinon `name`.
const LABEL: &str = "COALESCE(NULLIF(displayUsername, ''), NULLIF(username, ''), name)";

/// Le compte a-t-il un pointage (`TIMESHEET_USERS`, tous si vide) ?
fn is_worker(state: &AppState, username: Option<&str>) -> bool {
    let names = &state.cfg.timesheet_users;
    names.is_empty()
        || username.is_some_and(|name| names.iter().any(|w| w.eq_ignore_ascii_case(name)))
}

/// Comptes ayant un pointage : `(id, nom affiché)`, triés par nom.
async fn workers(state: &AppState) -> Result<Vec<(String, String)>, sqlx::Error> {
    let names = &state.cfg.timesheet_users;
    if names.is_empty() {
        return sqlx::query_as(sqlx::AssertSqlSafe(format!(
            "SELECT id, {LABEL} AS label FROM auth_user ORDER BY label ASC"
        )))
        .fetch_all(&state.pool)
        .await;
    }
    let sql = format!(
        "SELECT id, {LABEL} AS label FROM auth_user
         WHERE LOWER(username) IN ({}) ORDER BY label ASC",
        vec!["?"; names.len()].join(", ")
    );
    // SQL dynamique audité : uniquement des `?` (valeurs liées par bind).
    let mut query = sqlx::query_as(sqlx::AssertSqlSafe(sql));
    for name in names {
        query = query.bind(name);
    }
    query.fetch_all(&state.pool).await
}

/// Nom affiché du compte s'il a un pointage, `None` sinon (ou inconnu).
async fn worker_label(state: &AppState, user_id: &str) -> Result<Option<String>, sqlx::Error> {
    let row: Option<(Option<String>, String)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT username, {LABEL} FROM auth_user WHERE id = ?"
    )))
    .bind(user_id)
    .fetch_optional(&state.pool)
    .await?;
    Ok(row
        .filter(|(username, _)| is_worker(state, username.as_deref()))
        .map(|(_, label)| label))
}

/// Journées d'un compte sans pointage : 404, comme un compte inconnu.
async fn require_worker(state: &AppState, user_id: &str) -> Result<String, Response> {
    match worker_label(state, user_id).await {
        Ok(Some(label)) => Ok(label),
        Ok(None) => Err(fail(
            StatusCode::NOT_FOUND,
            "Pas de pointage pour cet utilisateur",
        )),
        Err(err) => Err(server_error(
            err,
            "Erreur lecture utilisateur",
            "Erreur de lecture",
        )),
    }
}

fn server_error(err: sqlx::Error, label: &str, message: &str) -> Response {
    eprintln!("{label}: {err}");
    fail(StatusCode::INTERNAL_SERVER_ERROR, message)
}

// ── Historique ────────────────────────────────────────────────────────────

/// Nature d'un changement inscrit dans `timesheet_history`.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Action {
    Create,
    Update,
    Delete,
}

impl Action {
    fn as_str(self) -> &'static str {
        match self {
            Action::Create => "create",
            Action::Update => "update",
            Action::Delete => "delete",
        }
    }
}

/// Journée telle qu'en base, verrouillée jusqu'à la fin de la transaction.
async fn lock_entry(
    tx: &mut Transaction<'_, MySql>,
    id: i32,
) -> Result<Option<EntryRow>, sqlx::Error> {
    sqlx::query_as::<_, EntryRow>(sqlx::AssertSqlSafe(format!(
        "SELECT {ENTRY_COLUMNS} FROM timesheet_entries WHERE id = ? FOR UPDATE"
    )))
    .bind(id)
    .fetch_optional(&mut **tx)
    .await
}

/// Inscrit un changement ; `before` / `after` : la journée avant et après
/// (absente à la création / à la suppression).
async fn record_change(
    tx: &mut Transaction<'_, MySql>,
    author_id: &str,
    action: Action,
    before: Option<&EntryRow>,
    after: Option<&EntryRow>,
) -> Result<(), sqlx::Error> {
    let Some(entry) = after.or(before) else {
        return Ok(());
    };
    let data = |row: Option<&EntryRow>| row.map(|r| r.to_json().to_string());
    sqlx::query(
        "INSERT INTO timesheet_history
           (entry_id, owner_id, entry_date, action, author_id, changed_at, before_data, after_data)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(entry.id)
    .bind(&entry.user_id)
    .bind(entry.date)
    .bind(action.as_str())
    .bind(author_id)
    .bind(Utc::now().naive_utc())
    .bind(data(before))
    .bind(data(after))
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Nom affiché de tous les comptes (quelques-uns seulement). Lu à part plutôt
/// que par jointure : les collations de `auth_user` et des tables du pointage
/// diffèrent en production.
async fn all_labels(state: &AppState) -> Result<HashMap<String, String>, sqlx::Error> {
    let rows: Vec<(String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT id, {LABEL} FROM auth_user"
    )))
    .fetch_all(&state.pool)
    .await?;
    Ok(rows.into_iter().collect())
}

/// Heure UTC au format ISO 8601 (`…Z`), lue telle quelle par `Date` côté client.
fn utc_iso(at: NaiveDateTime) -> String {
    at.format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

#[derive(sqlx::FromRow)]
struct HistoryRow {
    id: i32,
    entry_id: i32,
    action: String,
    author_id: String,
    changed_at: NaiveDateTime,
    before_data: Option<String>,
    after_data: Option<String>,
}

impl HistoryRow {
    /// Auteur et heure du changement ; `labels` : noms affichés par compte
    /// (l'identifiant si le compte n'existe plus).
    fn summary(&self, labels: &HashMap<String, String>) -> Value {
        json!({
            "action": self.action,
            "author_id": self.author_id,
            "author": labels.get(&self.author_id).unwrap_or(&self.author_id),
            "at": utc_iso(self.changed_at),
        })
    }

    fn to_json(&self, labels: &HashMap<String, String>) -> Value {
        let data = |text: &Option<String>| {
            text.as_deref()
                .and_then(|t| serde_json::from_str::<Value>(t).ok())
                .unwrap_or(Value::Null)
        };
        let mut value = self.summary(labels);
        value["id"] = json!(self.id);
        value["entry_id"] = json!(self.entry_id);
        value["before"] = data(&self.before_data);
        value["after"] = data(&self.after_data);
        value
    }
}

const HISTORY_COLUMNS: &str =
    "id, entry_id, action, author_id, changed_at, before_data, after_data";

/// Nombre maximal de changements renvoyés par `GET /api/timesheet/history`.
const HISTORY_LIMIT: u32 = 500;

/// Dernier changement de chaque journée du compte, par journée.
async fn last_changes(
    state: &AppState,
    owner: &str,
) -> Result<HashMap<i32, HistoryRow>, sqlx::Error> {
    let rows = sqlx::query_as::<_, HistoryRow>(sqlx::AssertSqlSafe(format!(
        "SELECT {HISTORY_COLUMNS} FROM timesheet_history
         WHERE id IN (SELECT MAX(id) FROM timesheet_history WHERE owner_id = ? GROUP BY entry_id)"
    )))
    .bind(owner)
    .fetch_all(&state.pool)
    .await?;
    Ok(rows.into_iter().map(|r| (r.entry_id, r)).collect())
}

// ── Handlers ──────────────────────────────────────────────────────────────

/// `GET /api/timesheet/users` : utilisateur connecté, comptes ayant un
/// pointage, et si la saisie est possible (au moins un compte avec pointage :
/// tout utilisateur connecté peut saisir leurs journées).
pub async fn list_users(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let me = match require_user(&state, &headers).await {
        Ok(user) => user,
        Err(res) => return res,
    };
    match workers(&state).await {
        Ok(rows) => json_response(
            StatusCode::OK,
            json!({
                "me": me.id,
                "canEdit": !rows.is_empty(),
                "users": rows
                    .into_iter()
                    .map(|(id, name)| json!({ "id": id, "name": name }))
                    .collect::<Vec<_>>(),
            }),
        ),
        Err(err) => server_error(err, "Erreur liste utilisateurs", "Erreur de lecture"),
    }
}

/// `GET /api/timesheet/entries?user=&from=&to=`
pub async fn list_entries(State(state): State<AppState>, headers: HeaderMap, uri: Uri) -> Response {
    let me = match require_user(&state, &headers).await {
        Ok(user) => user,
        Err(res) => return res,
    };
    let q = match parse_query(&uri, &me.id) {
        Ok(q) => q,
        Err(res) => return res,
    };
    if let Err(res) = require_worker(&state, &q.user_id).await {
        return res;
    }
    let read = async {
        Ok::<_, sqlx::Error>((
            fetch_entries(&state, &q).await?,
            last_changes(&state, &q.user_id).await?,
            all_labels(&state).await?,
        ))
    };
    match read.await {
        // `last_change` : dernier changement inscrit (null pour les journées
        // saisies avant l'historique).
        Ok((rows, changes, labels)) => json_response(
            StatusCode::OK,
            Value::Array(
                rows.iter()
                    .map(|row| {
                        let mut value = row.to_json();
                        value["last_change"] = changes
                            .get(&row.id)
                            .map_or(Value::Null, |c| c.summary(&labels));
                        value
                    })
                    .collect(),
            ),
        ),
        Err(err) => server_error(err, "Erreur lecture pointage", "Erreur de lecture"),
    }
}

/// `GET /api/timesheet/history?user=&from=&to=` : changements des journées
/// du compte (date de la journée dans la période), du plus récent au plus
/// ancien, au plus `HISTORY_LIMIT`.
pub async fn list_history(State(state): State<AppState>, headers: HeaderMap, uri: Uri) -> Response {
    let me = match require_user(&state, &headers).await {
        Ok(user) => user,
        Err(res) => return res,
    };
    let q = match parse_query(&uri, &me.id) {
        Ok(q) => q,
        Err(res) => return res,
    };
    if let Err(res) = require_worker(&state, &q.user_id).await {
        return res;
    }
    let read = async {
        let rows = sqlx::query_as::<_, HistoryRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {HISTORY_COLUMNS} FROM timesheet_history
             WHERE owner_id = ? AND (? IS NULL OR entry_date >= ?) AND (? IS NULL OR entry_date <= ?)
             ORDER BY id DESC LIMIT {HISTORY_LIMIT}"
        )))
        .bind(&q.user_id)
        .bind(q.from)
        .bind(q.from)
        .bind(q.to)
        .bind(q.to)
        .fetch_all(&state.pool)
        .await?;
        Ok::<_, sqlx::Error>((rows, all_labels(&state).await?))
    };
    match read.await {
        Ok((rows, labels)) => json_response(
            StatusCode::OK,
            Value::Array(rows.iter().map(|r| r.to_json(&labels)).collect()),
        ),
        Err(err) => server_error(err, "Erreur lecture historique", "Erreur de lecture"),
    }
}

fn duplicate_or_error(err: sqlx::Error, label: &str) -> Response {
    if err
        .as_database_error()
        .is_some_and(|e| e.is_unique_violation())
    {
        return fail(
            StatusCode::CONFLICT,
            "Une journée est déjà enregistrée à cette date",
        );
    }
    server_error(err, label, "Erreur d'enregistrement")
}

fn bind_day<'q>(
    query: sqlx::query::Query<'q, sqlx::MySql, sqlx::mysql::MySqlArguments>,
    day: &'q Day,
) -> sqlx::query::Query<'q, sqlx::MySql, sqlx::mysql::MySqlArguments> {
    let m = day.morning.as_ref();
    let a = day.afternoon.as_ref();
    query
        .bind(day.date)
        .bind(m.map(|h| h.start))
        .bind(m.map(|h| h.end))
        .bind(m.and_then(|h| h.tasks.as_deref()))
        .bind(m.is_some_and(|h| h.double))
        .bind(a.map(|h| h.start))
        .bind(a.map(|h| h.end))
        .bind(a.and_then(|h| h.tasks.as_deref()))
        .bind(a.is_some_and(|h| h.double))
}

/// `POST /api/timesheet/entries` : journée du compte `user_id` (par défaut
/// l'utilisateur connecté), qui doit avoir un pointage.
pub async fn create_entry(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let me = match require_user(&state, &headers).await {
        Ok(user) => user,
        Err(res) => return res,
    };
    let (day, user_id) = match read_day(&headers, body).await {
        Ok(read) => read,
        Err(res) => return res,
    };
    let user_id = user_id.unwrap_or_else(|| me.id.clone());
    if let Err(res) = require_worker(&state, &user_id).await {
        return res;
    }
    let write = async {
        let mut tx = state.pool.begin().await?;
        let query = sqlx::query(
            "INSERT INTO timesheet_entries
               (date, morning_start, morning_end, morning_tasks, morning_double,
                afternoon_start, afternoon_end, afternoon_tasks, afternoon_double, user_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        );
        let id = bind_day(query, &day)
            .bind(&user_id)
            .execute(&mut *tx)
            .await?
            .last_insert_id();
        let after = lock_entry(&mut tx, id as i32).await?;
        record_change(&mut tx, &me.id, Action::Create, None, after.as_ref()).await?;
        tx.commit().await?;
        Ok::<_, sqlx::Error>(id)
    };
    match write.await {
        Ok(id) => json_response(StatusCode::CREATED, json!({ "success": true, "id": id })),
        Err(err) => duplicate_or_error(err, "Erreur création pointage"),
    }
}

/// Vérifie que la journée existe et appartient à un compte ayant un
/// pointage ; renvoie ce compte.
async fn worker_entry(state: &AppState, id: i32) -> Result<String, Response> {
    let owner: Option<String> =
        sqlx::query_scalar("SELECT user_id FROM timesheet_entries WHERE id = ?")
            .bind(id)
            .fetch_optional(&state.pool)
            .await
            .map_err(|err| server_error(err, "Erreur lecture pointage", "Erreur de lecture"))?;
    let owner = owner.ok_or_else(|| fail(StatusCode::NOT_FOUND, "Journée introuvable"))?;
    if worker_label(state, &owner)
        .await
        .map_err(|err| server_error(err, "Erreur lecture utilisateur", "Erreur de lecture"))?
        .is_none()
    {
        return Err(fail(
            StatusCode::FORBIDDEN,
            "Cette journée n'est pas modifiable",
        ));
    }
    Ok(owner)
}

/// `PUT /api/timesheet/entries/{id}`
pub async fn update_entry(
    State(state): State<AppState>,
    Path(id): Path<i32>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let me = match require_user(&state, &headers).await {
        Ok(user) => user,
        Err(res) => return res,
    };
    // Le compte d'une journée existante ne change pas (`user_id` ignoré).
    let (day, _) = match read_day(&headers, body).await {
        Ok(read) => read,
        Err(res) => return res,
    };
    let owner = match worker_entry(&state, id).await {
        Ok(owner) => owner,
        Err(res) => return res,
    };
    let write = async {
        let mut tx = state.pool.begin().await?;
        let before = lock_entry(&mut tx, id).await?;
        let query = sqlx::query(
            "UPDATE timesheet_entries SET
               date = ?, morning_start = ?, morning_end = ?, morning_tasks = ?, morning_double = ?,
               afternoon_start = ?, afternoon_end = ?, afternoon_tasks = ?, afternoon_double = ?
             WHERE id = ? AND user_id = ?",
        );
        bind_day(query, &day)
            .bind(id)
            .bind(&owner)
            .execute(&mut *tx)
            .await?;
        let after = lock_entry(&mut tx, id).await?;
        // Même contenu renvoyé (double clic, formulaire validé sans
        // changement) : rien à inscrire.
        let changed =
            before.as_ref().map(EntryRow::to_json) != after.as_ref().map(EntryRow::to_json);
        if changed {
            record_change(
                &mut tx,
                &me.id,
                Action::Update,
                before.as_ref(),
                after.as_ref(),
            )
            .await?;
        }
        tx.commit().await
    };
    match write.await {
        Ok(()) => json_response(StatusCode::OK, json!({ "success": true })),
        Err(err) => duplicate_or_error(err, "Erreur modification pointage"),
    }
}

/// `DELETE /api/timesheet/entries/{id}`
pub async fn delete_entry(
    State(state): State<AppState>,
    Path(id): Path<i32>,
    headers: HeaderMap,
) -> Response {
    let me = match require_user(&state, &headers).await {
        Ok(user) => user,
        Err(res) => return res,
    };
    let owner = match worker_entry(&state, id).await {
        Ok(owner) => owner,
        Err(res) => return res,
    };
    let write = async {
        let mut tx = state.pool.begin().await?;
        let before = lock_entry(&mut tx, id).await?;
        let deleted = sqlx::query("DELETE FROM timesheet_entries WHERE id = ? AND user_id = ?")
            .bind(id)
            .bind(&owner)
            .execute(&mut *tx)
            .await?
            .rows_affected();
        if deleted > 0 {
            record_change(&mut tx, &me.id, Action::Delete, before.as_ref(), None).await?;
        }
        tx.commit().await
    };
    match write.await {
        Ok(()) => json_response(StatusCode::OK, json!({ "success": true })),
        Err(err) => server_error(err, "Erreur suppression pointage", "Erreur de suppression"),
    }
}

/// Nom de fichier ASCII sans caractère problématique pour `Content-Disposition`.
fn file_slug(value: &str) -> String {
    let slug: String = value
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect();
    let slug = slug.trim_matches('_').to_string();
    if slug.is_empty() {
        "utilisateur".into()
    } else {
        slug
    }
}

/// `GET /api/timesheet/export?user=&from=&to=` : feuille d'heures `.xlsx`.
pub async fn export_entries(
    State(state): State<AppState>,
    headers: HeaderMap,
    uri: Uri,
) -> Response {
    let me = match require_user(&state, &headers).await {
        Ok(user) => user,
        Err(res) => return res,
    };
    let q = match parse_query(&uri, &me.id) {
        Ok(q) => q,
        Err(res) => return res,
    };
    let label = match require_worker(&state, &q.user_id).await {
        Ok(label) => label,
        Err(res) => return res,
    };
    let rows = match fetch_entries(&state, &q).await {
        Ok(rows) => rows,
        Err(err) => return server_error(err, "Erreur export pointage", "Erreur lors de l'export"),
    };
    let days: Vec<Day> = rows
        .iter()
        .map(|r| Day {
            date: r.date,
            morning: r.morning(),
            afternoon: r.afternoon(),
        })
        .collect();
    let bytes = match build_workbook(&days) {
        Ok(bytes) => bytes,
        Err(err) => {
            eprintln!("Erreur génération Excel: {err}");
            return fail(StatusCode::INTERNAL_SERVER_ERROR, "Erreur lors de l'export");
        }
    };

    let period = match (q.from, q.to) {
        (Some(from), Some(to)) => format!("_{}_{}", from.format("%Y-%m-%d"), to.format("%Y-%m-%d")),
        (Some(from), None) => format!("_depuis_{}", from.format("%Y-%m-%d")),
        (None, Some(to)) => format!("_jusqu_{}", to.format("%Y-%m-%d")),
        (None, None) => String::new(),
    };
    let filename = format!("heures_{}{period}.xlsx", file_slug(&label));
    let mut res = (StatusCode::OK, bytes).into_response();
    res.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(XLSX_CONTENT_TYPE),
    );
    if let Ok(v) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
        res.headers_mut().insert(header::CONTENT_DISPOSITION, v);
    }
    res
}

// ── Classeur Excel ────────────────────────────────────────────────────────

/// Numéro de série Excel d'une date (jours depuis le 30/12/1899).
fn excel_date(date: NaiveDate) -> f64 {
    let epoch = NaiveDate::from_ymd_opt(1899, 12, 30).expect("date fixe");
    (date - epoch).num_days() as f64
}

/// Heure en fraction de journée, comme Excel la stocke.
fn excel_time(time: NaiveTime) -> f64 {
    f64::from(time.num_seconds_from_midnight()) / 86_400.0
}

fn minutes_fraction(minutes: i64) -> f64 {
    minutes as f64 / 1_440.0
}

/// Nom de colonne Excel (0 → A) ; la feuille n'en a que dix.
fn col_letter(col: u16) -> char {
    char::from(b'A' + col as u8)
}

/// Feuille d'heures au format habituel :
///
/// | Date | Matin (Début, Fin) | Total Matin | Travaux effectués | Après-midi (Début, Fin) | Total apm | Travaux effectués | Nbre h/jour |
///
/// Les totaux sont des formules (le tableau reste juste si on corrige une heure
/// dans Excel), avec leur valeur précalculée pour les lecteurs qui ne
/// recalculent pas. Une ligne « Total » termine la feuille.
pub fn build_workbook(days: &[Day]) -> Result<Vec<u8>, XlsxError> {
    const DATE: u16 = 0;
    const M_START: u16 = 1;
    const M_END: u16 = 2;
    const M_TOTAL: u16 = 3;
    const M_TASKS: u16 = 4;
    const A_START: u16 = 5;
    const A_END: u16 = 6;
    const A_TOTAL: u16 = 7;
    const A_TASKS: u16 = 8;
    const DAY_TOTAL: u16 = 9;
    const FIRST_ROW: u32 = 2;

    let border = |f: Format| f.set_border(FormatBorder::Thin);
    let header = border(
        Format::new()
            .set_bold()
            .set_align(FormatAlign::Center)
            .set_align(FormatAlign::VerticalCenter)
            .set_text_wrap()
            .set_background_color(0xD9EAD3),
    );
    let date_fmt = border(
        Format::new()
            .set_num_format("dd/mm/yyyy")
            .set_align(FormatAlign::Center),
    );
    let time_fmt = border(
        Format::new()
            .set_num_format("h:mm")
            .set_align(FormatAlign::Center),
    );
    let total_fmt = border(
        Format::new()
            .set_num_format("[h]:mm")
            .set_align(FormatAlign::Center),
    );
    let text_fmt = border(
        Format::new()
            .set_text_wrap()
            .set_align(FormatAlign::VerticalCenter),
    );
    let blank_fmt = border(Format::new());
    let sum_label = border(Format::new().set_bold());
    let sum_fmt = border(
        Format::new()
            .set_bold()
            .set_num_format("[h]:mm")
            .set_align(FormatAlign::Center),
    );

    let mut workbook = Workbook::new();
    let sheet = workbook.add_worksheet();
    sheet.set_name("Heures")?;

    // En-tête sur deux lignes, cellules fusionnées comme la feuille d'origine.
    sheet.merge_range(0, DATE, 1, DATE, "Date", &header)?;
    sheet.merge_range(0, M_START, 0, M_END, "Matin", &header)?;
    sheet.merge_range(0, M_TOTAL, 1, M_TOTAL, "Total Matin", &header)?;
    sheet.merge_range(0, M_TASKS, 1, M_TASKS, "Travaux effectués", &header)?;
    sheet.merge_range(0, A_START, 0, A_END, "Après-midi", &header)?;
    sheet.merge_range(0, A_TOTAL, 1, A_TOTAL, "Total apm", &header)?;
    sheet.merge_range(0, A_TASKS, 1, A_TASKS, "Travaux effectués", &header)?;
    sheet.merge_range(0, DAY_TOTAL, 1, DAY_TOTAL, "Nbre h/jour", &header)?;
    for col in [M_START, A_START] {
        sheet.write_string_with_format(1, col, "Début", &header)?;
    }
    for col in [M_END, A_END] {
        sheet.write_string_with_format(1, col, "Fin", &header)?;
    }

    let diff = |row: u32, start: u16, end: u16, double: bool, minutes: i64| {
        let n = row + 1;
        // MOD(…;1) : un après-midi qui passe minuit (fin < début) reste positif.
        // « *2 » : demi-journée cochée « x2 ».
        Formula::new(format!(
            "=MOD({}{n}-{}{n},1){}",
            col_letter(end),
            col_letter(start),
            if double { "*2" } else { "" }
        ))
        .set_result(minutes_fraction(minutes).to_string())
    };

    let mut total = [0i64; 3];
    for (i, day) in days.iter().enumerate() {
        let row = FIRST_ROW + i as u32;
        sheet.write_number_with_format(row, DATE, excel_date(day.date), &date_fmt)?;

        let halves = [
            (&day.morning, M_START, M_END, M_TOTAL, M_TASKS),
            (&day.afternoon, A_START, A_END, A_TOTAL, A_TASKS),
        ];
        let mut day_minutes = 0;
        for (k, (half, start, end, sum, tasks)) in halves.into_iter().enumerate() {
            let minutes = half.as_ref().map_or(0, HalfDay::counted_minutes);
            let double = half.as_ref().is_some_and(|h| h.double);
            match half {
                Some(h) => {
                    sheet.write_number_with_format(row, start, excel_time(h.start), &time_fmt)?;
                    sheet.write_number_with_format(row, end, excel_time(h.end), &time_fmt)?;
                    match &h.tasks {
                        Some(t) => sheet.write_string_with_format(row, tasks, t, &text_fmt)?,
                        None => sheet.write_blank(row, tasks, &text_fmt)?,
                    };
                }
                None => {
                    sheet.write_blank(row, start, &blank_fmt)?;
                    sheet.write_blank(row, end, &blank_fmt)?;
                    sheet.write_blank(row, tasks, &text_fmt)?;
                }
            }
            sheet.write_formula_with_format(
                row,
                sum,
                diff(row, start, end, double, minutes),
                &total_fmt,
            )?;
            total[k] += minutes;
            day_minutes += minutes;
        }
        let n = row + 1;
        sheet.write_formula_with_format(
            row,
            DAY_TOTAL,
            Formula::new(format!(
                "={}{n}+{}{n}",
                col_letter(M_TOTAL),
                col_letter(A_TOTAL)
            ))
            .set_result(minutes_fraction(day_minutes).to_string()),
            &total_fmt,
        )?;
        total[2] += day_minutes;
    }

    // Ligne « Total ».
    let sum_row = FIRST_ROW + days.len() as u32;
    sheet.write_string_with_format(sum_row, DATE, "Total", &sum_label)?;
    for col in [M_START, M_END, M_TASKS, A_START, A_END, A_TASKS] {
        sheet.write_blank(sum_row, col, &sum_label)?;
    }
    for (col, minutes) in [
        (M_TOTAL, total[0]),
        (A_TOTAL, total[1]),
        (DAY_TOTAL, total[2]),
    ] {
        if days.is_empty() {
            sheet.write_number_with_format(sum_row, col, 0.0, &sum_fmt)?;
        } else {
            let c = col_letter(col);
            let formula = Formula::new(format!("=SUM({c}{}:{c}{sum_row})", FIRST_ROW + 1))
                .set_result(minutes_fraction(minutes).to_string());
            sheet.write_formula_with_format(sum_row, col, formula, &sum_fmt)?;
        }
    }

    for (col, width) in [
        (DATE, 12.0),
        (M_START, 8.0),
        (M_END, 8.0),
        (M_TOTAL, 9.0),
        (M_TASKS, 40.0),
        (A_START, 8.0),
        (A_END, 8.0),
        (A_TOTAL, 9.0),
        (A_TASKS, 40.0),
        (DAY_TOTAL, 10.0),
    ] {
        sheet.set_column_width(col, width)?;
    }
    sheet.set_freeze_panes(FIRST_ROW, 1)?;
    sheet.set_repeat_rows(0, FIRST_ROW - 1)?;
    sheet.set_landscape();
    sheet.set_print_fit_to_pages(1, 0);

    workbook.save_to_buffer()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(date: &str, m: (&str, &str, &str), a: (&str, &str, &str)) -> EntryInput {
        let s = |v: &str| Some(v.to_string());
        EntryInput {
            date: s(date),
            morning_start: s(m.0),
            morning_end: s(m.1),
            morning_tasks: s(m.2),
            afternoon_start: s(a.0),
            afternoon_end: s(a.1),
            afternoon_tasks: s(a.2),
            ..Default::default()
        }
    }

    fn t(h: u32, m: u32) -> NaiveTime {
        NaiveTime::from_hms_opt(h, m, 0).unwrap()
    }

    #[test]
    fn journee_complete() {
        let day = validate(&input(
            "2026-04-13",
            ("06:00", "11:00", " comptage betterave "),
            ("15:00", "21:00", "terrier maïs"),
        ))
        .unwrap();
        assert_eq!(day.date, NaiveDate::from_ymd_opt(2026, 4, 13).unwrap());
        let m = day.morning.unwrap();
        assert_eq!((m.start, m.end), (t(6, 0), t(11, 0)));
        assert_eq!(m.tasks.as_deref(), Some("comptage betterave"));
        assert_eq!(m.minutes() + day.afternoon.unwrap().minutes(), 11 * 60);
    }

    #[test]
    fn demi_journee_vide_et_secondes_ignorees() {
        let day = validate(&input(
            "2026-01-17",
            ("", "", ""),
            ("13:00:00", "16:30", ""),
        ))
        .unwrap();
        assert!(day.morning.is_none());
        let a = day.afternoon.unwrap();
        assert_eq!(a.minutes(), 210);
        assert_eq!(a.tasks, None);
    }

    #[test]
    fn horaires_atypiques_acceptes() {
        // Moisson de 11 h à 23 h saisie l'après-midi, labour de 8 h à 18 h le matin.
        assert!(
            validate(&input(
                "2026-07-10",
                ("", "", ""),
                ("11:00", "23:00", "moisson")
            ))
            .is_ok()
        );
        assert!(
            validate(&input(
                "2026-09-29",
                ("08:00", "18:00", "labour"),
                ("", "", "")
            ))
            .is_ok()
        );
    }

    #[test]
    fn apres_midi_apres_minuit() {
        // Moisson de 22 h à 3 h du matin : 5 h, fin le lendemain.
        let day = validate(&input(
            "2023-07-18",
            ("09:00", "12:00", "betteraves montées"),
            ("22:00", "03:00", "moisson"),
        ))
        .unwrap();
        let a = day.afternoon.unwrap();
        assert_eq!((a.start, a.end), (t(22, 0), t(3, 0)));
        assert_eq!(a.minutes(), 5 * 60);
        // Jusqu'à 6 h du matin seulement : au-delà, c'est une erreur de saisie.
        assert!(validate(&input("2023-07-18", ("", "", ""), ("19:00", "06:00", ""))).is_ok());
        let err = validate(&input("2023-07-18", ("", "", ""), ("14:00", "13:00", ""))).unwrap_err();
        assert!(err.contains("lendemain"), "{err}");
        assert!(validate(&input("2023-07-18", ("", "", ""), ("14:00", "14:00", ""))).is_err());
        // Le matin ne passe jamais minuit.
        assert!(validate(&input("2023-07-18", ("23:00", "02:00", ""), ("", "", ""))).is_err());
    }

    #[test]
    fn case_x2_double_les_heures() {
        let mut i = input(
            "2026-05-01",
            ("10:00", "12:00", "apport blé"),
            ("15:00", "21:00", "apport blé"),
        );
        i.afternoon_double = true;
        let day = validate(&i).unwrap();
        let (m, a) = (day.morning.unwrap(), day.afternoon.unwrap());
        assert!(!m.double && a.double);
        assert_eq!(m.counted_minutes(), 2 * 60);
        // Horaires inchangés, heures comptées doublées.
        assert_eq!((a.start, a.end, a.minutes()), (t(15, 0), t(21, 0), 6 * 60));
        assert_eq!(a.counted_minutes(), 12 * 60);
        // Après minuit aussi.
        let mut i = input("2023-07-18", ("", "", ""), ("22:00", "03:00", ""));
        i.afternoon_double = true;
        assert_eq!(
            validate(&i).unwrap().afternoon.unwrap().counted_minutes(),
            10 * 60
        );
        // x2 sans horaires : erreur, comme des travaux sans horaires.
        let mut i = input("2026-05-01", ("", "", ""), ("15:00", "21:00", ""));
        i.morning_double = true;
        assert!(validate(&i).unwrap_err().starts_with("Matin"));
    }

    #[test]
    fn erreurs_de_saisie() {
        let err = |i: EntryInput| validate(&i).unwrap_err();
        assert_eq!(
            err(input("", ("9:00", "12:00", ""), ("", "", ""))),
            "Date invalide"
        );
        assert_eq!(
            err(input("13/04/2026", ("09:00", "12:00", ""), ("", "", ""))),
            "Date invalide"
        );
        assert_eq!(
            err(input("2026-04-13", ("", "", ""), ("", "", ""))),
            "Renseignez au moins une demi-journée"
        );
        assert!(err(input("2026-04-13", ("09:00", "", ""), ("", "", ""))).starts_with("Matin"));
        assert!(err(input("2026-04-13", ("12:00", "09:00", ""), ("", "", ""))).contains("après"));
        assert!(err(input("2026-04-13", ("12:00", "12:00", ""), ("", "", ""))).contains("après"));
        assert!(
            err(input("2026-04-13", ("", "", ""), ("", "", "labour"))).starts_with("Après-midi")
        );
        assert!(
            err(input("2026-04-13", ("25:00", "26:00", ""), ("", "", ""))).contains("invalide")
        );
        assert!(
            err(input(
                "2026-04-13",
                ("09:00", "14:00", ""),
                ("13:00", "17:00", "")
            ))
            .contains("chevauchent")
        );
        let long = "x".repeat(MAX_TASKS_LEN + 1);
        assert!(
            err(input("2026-04-13", ("09:00", "12:00", &long), ("", "", ""))).contains("limités")
        );
    }

    #[test]
    fn conversions_excel() {
        assert_eq!(
            excel_date(NaiveDate::from_ymd_opt(1900, 1, 1).unwrap()),
            2.0
        );
        assert_eq!(
            excel_date(NaiveDate::from_ymd_opt(2026, 4, 13).unwrap()),
            46125.0
        );
        assert_eq!(excel_time(t(6, 0)), 0.25);
        assert_eq!(excel_time(t(18, 0)), 0.75);
        assert_eq!(minutes_fraction(180), 0.125);
        assert_eq!(col_letter(0), 'A');
        assert_eq!(col_letter(9), 'J');
    }

    #[test]
    fn historique_formats() {
        let at = NaiveDate::from_ymd_opt(2026, 11, 28)
            .unwrap()
            .and_hms_opt(21, 12, 5)
            .unwrap();
        assert_eq!(utc_iso(at), "2026-11-28T21:12:05Z");
        assert_eq!(Action::Update.as_str(), "update");
        let row = HistoryRow {
            id: 3,
            entry_id: 7,
            action: "delete".into(),
            author_id: "parti".into(),
            changed_at: at,
            before_data: Some(r#"{"date":"2026-07-10"}"#.into()),
            after_data: None,
        };
        // Compte supprimé depuis : son identifiant tient lieu de nom.
        let value = row.to_json(&HashMap::new());
        assert_eq!(value["author"], "parti");
        assert_eq!(value["before"]["date"], "2026-07-10");
        assert_eq!(value["after"], Value::Null);
        assert_eq!(value["entry_id"], 7);
    }

    #[test]
    fn nom_de_fichier() {
        assert_eq!(file_slug("Jean Dupré"), "jean_dupr");
        assert_eq!(file_slug("../.."), "utilisateur");
    }

    #[test]
    fn classeur_genere() {
        let mut double = input("2026-05-01", ("", "", ""), ("15:00", "21:00", "apport blé"));
        double.afternoon_double = true;
        let days = vec![
            validate(&double).unwrap(),
            validate(&input(
                "2025-12-21",
                ("10:00", "13:00", "labour"),
                ("", "", ""),
            ))
            .unwrap(),
            validate(&input(
                "2026-04-13",
                ("06:00", "11:00", "comptage"),
                ("15:00", "21:00", "terrier"),
            ))
            .unwrap(),
            validate(&input(
                "2023-07-18",
                ("", "", ""),
                ("22:00", "03:00", "moisson"),
            ))
            .unwrap(),
        ];
        for days in [days.as_slice(), &[]] {
            let bytes = build_workbook(days).unwrap();
            assert!(bytes.starts_with(b"PK"), "fichier xlsx (zip)");
        }
    }
}
