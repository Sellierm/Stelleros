use axum::http::{Method, StatusCode, header};
use serde_json::{Value, json};
use sqlx::MySqlPool;

use super::{TestApp, TestResponse};

fn day(date: &str) -> Value {
    json!({
        "date": date,
        "morning_start": "09:00",
        "morning_end": "12:00",
        "morning_tasks": "labour",
        "afternoon_start": "",
        "afternoon_end": "",
        "afternoon_tasks": "",
    })
}

async fn create(app: &TestApp, cookie: &str, body: Value) -> TestResponse {
    app.request(
        Method::POST,
        "/api/timesheet/entries",
        Some(cookie),
        Some(body),
    )
    .await
}

/// Second utilisateur avec une journée saisie ; renvoie l'id de la journée.
async fn other_user_entry(app: &TestApp) -> u64 {
    sqlx::query(
        "INSERT INTO auth_user (id, name, email, emailVerified, username, displayUsername) VALUES ('u2', 'Ouvrier', 'ouvrier@example.test', 1, 'ouvrier', 'Saisonnier')",
    )
    .execute(app.pool())
    .await
    .expect("auth_user u2");
    sqlx::query(
        "INSERT INTO timesheet_entries (user_id, date, afternoon_start, afternoon_end, afternoon_tasks) VALUES ('u2', '2026-07-10', '11:00', '23:00', 'moisson')",
    )
    .execute(app.pool())
    .await
    .expect("journée u2")
    .last_insert_id()
}

#[sqlx::test]
#[ignore = "nécessite DATABASE_URL"]
async fn pointage_crud(pool: MySqlPool) {
    let app = TestApp::new(pool);
    let cookie = app.login().await;

    let res = app.get("/api/timesheet/users", &cookie).await;
    assert_eq!(res.status, StatusCode::OK, "{}", res.text);
    assert_eq!(res.body["me"], "u1");
    assert_eq!(res.body["canEdit"], true);
    assert_eq!(
        res.body["users"],
        json!([{ "id": "u1", "name": "testeur" }])
    );

    let res = create(&app, &cookie, day("2026-04-13")).await;
    assert_eq!(res.status, StatusCode::CREATED, "{}", res.text);
    let id = res.body["id"].as_u64().expect("id");

    let mut res = app.get("/api/timesheet/entries", &cookie).await;
    assert_eq!(res.status, StatusCode::OK);
    // Dernier changement (heure variable) : vérifié à part.
    let change = res.body[0]
        .as_object_mut()
        .and_then(|e| e.remove("last_change"))
        .expect("last_change");
    assert_eq!(change["action"], "create");
    assert_eq!(change["author"], "testeur");
    assert_eq!(
        res.body,
        json!([{
            "id": id,
            "user_id": "u1",
            "date": "2026-04-13",
            "morning_start": "09:00",
            "morning_end": "12:00",
            "morning_tasks": "labour",
            "morning_double": false,
            "afternoon_start": null,
            "afternoon_end": null,
            "afternoon_tasks": null,
            "afternoon_double": false,
        }])
    );

    // Une seule journée par date.
    let res = create(&app, &cookie, day("2026-04-13")).await;
    assert_eq!(res.status, StatusCode::CONFLICT);

    // Validation côté serveur, message renvoyé au client.
    let res = create(
        &app,
        &cookie,
        json!({ "date": "2026-04-14", "morning_start": "12:00", "morning_end": "09:00" }),
    )
    .await;
    assert_eq!(res.status, StatusCode::BAD_REQUEST);
    assert!(res.body["message"].as_str().unwrap().starts_with("Matin"));

    let mut updated = day("2026-04-13");
    updated["afternoon_start"] = json!("14:00");
    updated["afternoon_end"] = json!("18:30");
    updated["afternoon_tasks"] = json!("terrier");
    let res = app
        .request(
            Method::PUT,
            &format!("/api/timesheet/entries/{id}"),
            Some(&cookie),
            Some(updated.clone()),
        )
        .await;
    assert_eq!(res.status, StatusCode::OK, "{}", res.text);
    // Même contenu renvoyé deux fois : toujours un succès.
    let res = app
        .request(
            Method::PUT,
            &format!("/api/timesheet/entries/{id}"),
            Some(&cookie),
            Some(updated),
        )
        .await;
    assert_eq!(res.status, StatusCode::OK, "{}", res.text);
    let res = app.get("/api/timesheet/entries", &cookie).await;
    assert_eq!(res.body[0]["afternoon_end"], "18:30");

    // Changer la date vers une date déjà prise : conflit.
    let res = create(&app, &cookie, day("2026-04-20")).await;
    assert_eq!(res.status, StatusCode::CREATED);
    let res = app
        .request(
            Method::PUT,
            &format!("/api/timesheet/entries/{id}"),
            Some(&cookie),
            Some(day("2026-04-20")),
        )
        .await;
    assert_eq!(res.status, StatusCode::CONFLICT);

    let res = app
        .request(
            Method::DELETE,
            &format!("/api/timesheet/entries/{id}"),
            Some(&cookie),
            None,
        )
        .await;
    assert_eq!(res.status, StatusCode::OK);
    let res = app
        .request(
            Method::DELETE,
            &format!("/api/timesheet/entries/{id}"),
            Some(&cookie),
            None,
        )
        .await;
    assert_eq!(res.status, StatusCode::NOT_FOUND);
    let res = app.get("/api/timesheet/entries", &cookie).await;
    assert_eq!(res.body.as_array().unwrap().len(), 1);
}

#[sqlx::test]
#[ignore = "nécessite DATABASE_URL"]
async fn pointage_periode(pool: MySqlPool) {
    let app = TestApp::new(pool);
    let cookie = app.login().await;
    for date in ["2026-03-31", "2026-04-01", "2026-04-30", "2026-05-01"] {
        let res = create(&app, &cookie, day(date)).await;
        assert_eq!(res.status, StatusCode::CREATED, "{}", res.text);
    }

    let dates = |res: &TestResponse| -> Vec<String> {
        res.body
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["date"].as_str().unwrap().to_string())
            .collect()
    };
    let res = app
        .get(
            "/api/timesheet/entries?from=2026-04-01&to=2026-04-30",
            &cookie,
        )
        .await;
    assert_eq!(dates(&res), ["2026-04-01", "2026-04-30"]);
    let res = app
        .get("/api/timesheet/entries?from=2026-04-30", &cookie)
        .await;
    assert_eq!(dates(&res), ["2026-04-30", "2026-05-01"]);

    let res = app
        .get("/api/timesheet/entries?from=30/04/2026", &cookie)
        .await;
    assert_eq!(res.status, StatusCode::BAD_REQUEST);
}

#[sqlx::test]
#[ignore = "nécessite DATABASE_URL"]
async fn pointage_autres_utilisateurs(pool: MySqlPool) {
    let app = TestApp::new(pool);
    let cookie = app.login().await;
    let other = other_user_entry(&app).await;

    // Consultable…
    let res = app.get("/api/timesheet/entries?user=u2", &cookie).await;
    assert_eq!(res.status, StatusCode::OK);
    assert_eq!(res.body[0]["afternoon_tasks"], "moisson");
    let res = app.get("/api/timesheet/users", &cookie).await;
    assert_eq!(res.body["users"].as_array().unwrap().len(), 2);

    // …et modifiable par tout utilisateur connecté.
    let res = app
        .request(
            Method::PUT,
            &format!("/api/timesheet/entries/{other}"),
            Some(&cookie),
            Some(day("2026-07-10")),
        )
        .await;
    assert_eq!(res.status, StatusCode::OK, "{}", res.text);
    let res = app.get("/api/timesheet/entries?user=u2", &cookie).await;
    assert_eq!(res.body[0]["morning_tasks"], "labour");
    assert_eq!(res.body[0]["user_id"], "u2");

    let mut body = day("2026-07-11");
    body["user_id"] = json!("u2");
    let res = create(&app, &cookie, body).await;
    assert_eq!(res.status, StatusCode::CREATED, "{}", res.text);
    let owner: String =
        sqlx::query_scalar("SELECT user_id FROM timesheet_entries WHERE date = '2026-07-11'")
            .fetch_one(app.pool())
            .await
            .unwrap();
    assert_eq!(owner, "u2");

    let res = app
        .request(
            Method::DELETE,
            &format!("/api/timesheet/entries/{other}"),
            Some(&cookie),
            None,
        )
        .await;
    assert_eq!(res.status, StatusCode::OK);
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM timesheet_entries")
        .fetch_one(app.pool())
        .await
        .unwrap();
    assert_eq!(count, 1);
}

#[sqlx::test]
#[ignore = "nécessite DATABASE_URL"]
async fn pointage_export_excel(pool: MySqlPool) {
    let app = TestApp::new(pool);
    let cookie = app.login().await;
    other_user_entry(&app).await;

    let res = app
        .get(
            "/api/timesheet/export?user=u2&from=2026-07-01&to=2026-07-31",
            &cookie,
        )
        .await;
    assert_eq!(res.status, StatusCode::OK, "{}", res.text);
    assert_eq!(
        res.headers[header::CONTENT_TYPE],
        crate::routes::timesheet::XLSX_CONTENT_TYPE
    );
    assert_eq!(
        res.headers[header::CONTENT_DISPOSITION],
        "attachment; filename=\"heures_saisonnier_2026-07-01_2026-07-31.xlsx\""
    );
    assert!(res.text.starts_with("PK"), "fichier xlsx (zip)");

    // Feuille vide : toujours un classeur valide.
    let res = app.get("/api/timesheet/export", &cookie).await;
    assert_eq!(res.status, StatusCode::OK);
    assert!(res.text.starts_with("PK"));

    let res = app.get("/api/timesheet/export?user=inconnu", &cookie).await;
    assert_eq!(res.status, StatusCode::NOT_FOUND);
}

#[sqlx::test]
#[ignore = "nécessite DATABASE_URL"]
async fn pointage_sans_session(pool: MySqlPool) {
    let app = TestApp::new(pool);
    for uri in [
        "/api/timesheet/users",
        "/api/timesheet/entries",
        "/api/timesheet/export",
    ] {
        let res = app.request(Method::GET, uri, None, None).await;
        assert_eq!(res.status, StatusCode::UNAUTHORIZED, "{uri}");
    }
    let res = app
        .request(
            Method::POST,
            "/api/timesheet/entries",
            None,
            Some(day("2026-04-13")),
        )
        .await;
    assert_eq!(res.status, StatusCode::UNAUTHORIZED);
}

#[sqlx::test]
#[ignore = "nécessite DATABASE_URL"]
async fn pointage_apres_minuit(pool: MySqlPool) {
    let app = TestApp::new(pool);
    let cookie = app.login().await;
    let res = create(
        &app,
        &cookie,
        json!({
            "date": "2023-07-18",
            "morning_start": "09:00",
            "morning_end": "12:00",
            "afternoon_start": "22:00",
            "afternoon_end": "03:00",
            "afternoon_tasks": "moisson",
            "afternoon_double": true,
        }),
    )
    .await;
    assert_eq!(res.status, StatusCode::CREATED, "{}", res.text);
    let res = app.get("/api/timesheet/entries", &cookie).await;
    assert_eq!(res.body[0]["afternoon_start"], "22:00");
    assert_eq!(res.body[0]["afternoon_end"], "03:00");
    assert_eq!(res.body[0]["morning_double"], false);
    assert_eq!(res.body[0]["afternoon_double"], true);

    let res = app.get("/api/timesheet/export", &cookie).await;
    assert_eq!(res.status, StatusCode::OK);
}

/// Compte connecté sans pointage (ex. les parents) : consultation, export et
/// saisie des journées des comptes ayant un pointage, rien d'autre.
#[sqlx::test]
#[ignore = "nécessite DATABASE_URL"]
async fn pointage_compte_sans_pointage(pool: MySqlPool) {
    let app = TestApp::with_config(pool, |cfg| cfg.timesheet_users = vec!["ouvrier".into()]);
    let cookie = app.login().await;
    other_user_entry(&app).await;
    sqlx::query(
        "INSERT INTO auth_user (id, name, email, emailVerified, username, displayUsername) VALUES ('u3', 'Patronne', 'patronne@example.test', 1, 'patronne', 'Patronne')",
    )
    .execute(app.pool())
    .await
    .expect("auth_user u3");

    let res = app.get("/api/timesheet/users", &cookie).await;
    assert_eq!(res.status, StatusCode::OK);
    assert_eq!(res.body["canEdit"], true);
    assert_eq!(
        res.body["users"],
        json!([{ "id": "u2", "name": "Saisonnier" }])
    );

    let res = app.get("/api/timesheet/entries?user=u2", &cookie).await;
    assert_eq!(res.status, StatusCode::OK);
    assert_eq!(res.body.as_array().unwrap().len(), 1);
    let res = app.get("/api/timesheet/export?user=u2", &cookie).await;
    assert_eq!(res.status, StatusCode::OK);

    // Ni sa propre feuille, ni celle d'un autre compte sans pointage.
    for uri in [
        "/api/timesheet/entries",
        "/api/timesheet/entries?user=u3",
        "/api/timesheet/export?user=u3",
    ] {
        let res = app.get(uri, &cookie).await;
        assert_eq!(res.status, StatusCode::NOT_FOUND, "{uri}");
    }

    // Pas de saisie pour soi ni pour un autre compte sans pointage…
    let res = create(&app, &cookie, day("2026-04-13")).await;
    assert_eq!(res.status, StatusCode::NOT_FOUND);
    let mut body = day("2026-04-13");
    body["user_id"] = json!("u3");
    let res = create(&app, &cookie, body).await;
    assert_eq!(res.status, StatusCode::NOT_FOUND);
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM timesheet_entries")
        .fetch_one(app.pool())
        .await
        .unwrap();
    assert_eq!(count, 1);

    // …ni modification d'une journée d'un compte sans pointage…
    let orphan = sqlx::query(
        "INSERT INTO timesheet_entries (user_id, date, morning_start, morning_end) VALUES ('u3', '2026-04-14', '08:00', '12:00')",
    )
    .execute(app.pool())
    .await
    .expect("journée u3")
    .last_insert_id();
    let res = app
        .request(
            Method::PUT,
            &format!("/api/timesheet/entries/{orphan}"),
            Some(&cookie),
            Some(day("2026-04-14")),
        )
        .await;
    assert_eq!(res.status, StatusCode::FORBIDDEN);
    let res = app
        .request(
            Method::DELETE,
            &format!("/api/timesheet/entries/{orphan}"),
            Some(&cookie),
            None,
        )
        .await;
    assert_eq!(res.status, StatusCode::FORBIDDEN);

    // …mais saisie pour un compte qui en a un.
    let mut body = day("2026-04-13");
    body["user_id"] = json!("u2");
    let res = create(&app, &cookie, body).await;
    assert_eq!(res.status, StatusCode::CREATED, "{}", res.text);
}

/// Chaque création, modification ou suppression est inscrite avec son auteur ;
/// une modification sans changement ne l'est pas.
#[sqlx::test]
#[ignore = "nécessite DATABASE_URL"]
async fn pointage_historique(pool: MySqlPool) {
    let app = TestApp::new(pool);
    let cookie = app.login().await;
    // Journée de u2 saisie avant l'historique : pas de dernier changement.
    let other = other_user_entry(&app).await;
    let res = app.get("/api/timesheet/entries?user=u2", &cookie).await;
    assert_eq!(res.body[0]["last_change"], Value::Null);

    // u1 modifie la journée de u2 (deux fois le même contenu).
    for _ in 0..2 {
        let res = app
            .request(
                Method::PUT,
                &format!("/api/timesheet/entries/{other}"),
                Some(&cookie),
                Some(day("2026-07-10")),
            )
            .await;
        assert_eq!(res.status, StatusCode::OK, "{}", res.text);
    }
    let res = app.get("/api/timesheet/entries?user=u2", &cookie).await;
    let change = &res.body[0]["last_change"];
    assert_eq!(change["action"], "update");
    assert_eq!(change["author_id"], "u1");
    assert_eq!(change["author"], "testeur");
    assert!(change["at"].as_str().unwrap().ends_with('Z'), "{change}");

    // u1 crée puis supprime une journée de u2.
    let mut body = day("2026-07-11");
    body["user_id"] = json!("u2");
    let res = create(&app, &cookie, body).await;
    assert_eq!(res.status, StatusCode::CREATED, "{}", res.text);
    let created = res.body["id"].as_u64().unwrap();
    let res = app.get("/api/timesheet/entries?user=u2", &cookie).await;
    assert_eq!(res.body[1]["last_change"]["action"], "create");
    let res = app
        .request(
            Method::DELETE,
            &format!("/api/timesheet/entries/{created}"),
            Some(&cookie),
            None,
        )
        .await;
    assert_eq!(res.status, StatusCode::OK);

    let res = app.get("/api/timesheet/history?user=u2", &cookie).await;
    assert_eq!(res.status, StatusCode::OK, "{}", res.text);
    let history = res.body.as_array().unwrap();
    let actions: Vec<&str> = history
        .iter()
        .map(|h| h["action"].as_str().unwrap())
        .collect();
    assert_eq!(actions, ["delete", "create", "update"]);
    let (deleted, created_h, updated) = (&history[0], &history[1], &history[2]);
    assert_eq!(deleted["entry_id"], created);
    assert_eq!(deleted["before"]["date"], "2026-07-11");
    assert_eq!(deleted["after"], Value::Null);
    assert_eq!(created_h["before"], Value::Null);
    assert_eq!(created_h["after"]["user_id"], "u2");
    assert_eq!(updated["before"]["afternoon_tasks"], "moisson");
    assert_eq!(updated["before"]["morning_start"], Value::Null);
    assert_eq!(updated["after"]["morning_tasks"], "labour");
    assert_eq!(updated["after"]["afternoon_start"], Value::Null);
    assert!(history.iter().all(|h| h["author"] == "testeur"));

    // Période : date de la journée.
    let res = app
        .get(
            "/api/timesheet/history?user=u2&from=2026-07-11&to=2026-07-31",
            &cookie,
        )
        .await;
    assert_eq!(res.body.as_array().unwrap().len(), 2);

    // Comptes sans pointage et sans session, comme les journées.
    let res = app
        .get("/api/timesheet/history?user=inconnu", &cookie)
        .await;
    assert_eq!(res.status, StatusCode::NOT_FOUND);
    let res = app
        .request(Method::GET, "/api/timesheet/history", None, None)
        .await;
    assert_eq!(res.status, StatusCode::UNAUTHORIZED);
}
