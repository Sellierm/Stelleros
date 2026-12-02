// Les handlers renvoient `Result<_, Response>` : la taille de `Response`
// est sans importance ici.
#![allow(clippy::result_large_err, clippy::large_enum_variant)]

mod auth;
mod config;
mod db;
#[cfg(test)]
mod db_tests;
mod js;
mod location;
mod middleware;
mod routes;
mod sencrop;
mod socket;
mod state;
mod track;

use std::net::SocketAddr;
use std::sync::Arc;

use axum::Router;
use axum::routing::{any, get, post, put};
use socketioxide::SocketIo;
use tower_http::compression::predicate::{DefaultPredicate, NotForContentType, Predicate};

use crate::config::Config;
use crate::state::{AppState, Inner};

fn build_router(state: AppState, socket_layer: socketioxide::layer::SocketIoLayer) -> Router {
    let phyto = Router::new()
        .route(
            "/api/phyto/products",
            get(routes::phyto::list_products).post(routes::phyto::create_product),
        )
        .route(
            "/api/phyto/products/{id}",
            put(routes::phyto::update_product).delete(routes::phyto::delete_product),
        )
        .route(
            "/api/phyto/applications",
            get(routes::phyto::list_applications).post(routes::phyto::create_application),
        )
        .route(
            "/api/phyto/applications/{id}",
            put(routes::phyto::update_application).delete(routes::phyto::delete_application),
        )
        .route("/api/phyto/export", get(routes::phyto::export_applications))
        .route(
            "/api/phyto/products/export",
            get(routes::phyto::export_products),
        )
        .route_layer(axum::middleware::from_fn_with_state(
            state.clone(),
            middleware::phyto_limit,
        ));

    let timesheet = Router::new()
        .route("/api/timesheet/users", get(routes::timesheet::list_users))
        .route(
            "/api/timesheet/entries",
            get(routes::timesheet::list_entries).post(routes::timesheet::create_entry),
        )
        .route(
            "/api/timesheet/entries/{id}",
            put(routes::timesheet::update_entry).delete(routes::timesheet::delete_entry),
        )
        .route(
            "/api/timesheet/history",
            get(routes::timesheet::list_history),
        )
        .route(
            "/api/timesheet/export",
            get(routes::timesheet::export_entries),
        )
        .route_layer(axum::middleware::from_fn_with_state(
            state.clone(),
            middleware::timesheet_limit,
        ));

    let location = Router::new()
        .route("/api/location", post(routes::gps::post_location))
        .route_layer(axum::middleware::from_fn_with_state(
            state.clone(),
            middleware::location_limit,
        ));

    let gps_update = Router::new()
        .route("/api/gps-sender/version", get(routes::gps_update::version))
        .route("/api/gps-sender/apk", get(routes::gps_update::apk))
        .route_layer(axum::middleware::from_fn_with_state(
            state.clone(),
            middleware::gps_update_limit,
        ));

    Router::new()
        .route("/api/auth/{*rest}", any(auth::handler))
        .route("/api/config", get(routes::get_config))
        .route("/api/env", get(routes::get_env))
        .route("/api/health", get(routes::get_health))
        .route("/api/forecast", get(routes::get_forecast))
        .route("/api/latest-positions", get(routes::gps::latest_positions))
        .route(
            "/api/positions-history",
            get(routes::gps::positions_history),
        )
        .route("/api/positions-dates", get(routes::gps::positions_dates))
        .merge(location)
        .merge(gps_update)
        .merge(phyto)
        .merge(timesheet)
        .fallback(routes::fallback)
        .method_not_allowed_fallback(routes::fallback)
        .with_state(state.clone())
        // Sous la couche Socket.IO : seules les réponses HTTP sont compressées.
        .layer(
            tower_http::compression::CompressionLayer::new().compress_when(
                DefaultPredicate::new().and(NotForContentType::const_new(
                    routes::gps_update::APK_CONTENT_TYPE,
                )),
            ),
        )
        .layer(socket_layer)
        .layer(axum::middleware::from_fn_with_state(
            state,
            middleware::edge,
        ))
}

async fn compact_gps_command(state: &AppState, args: &[String]) -> i32 {
    let parse =
        |s: Option<&String>| s.and_then(|s| chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").ok());
    let (Some(from), Some(to)) = (parse(args.first()), parse(args.get(1))) else {
        eprintln!("Usage : farm-server compact-gps AAAA-MM-JJ AAAA-MM-JJ");
        return 2;
    };
    let today = chrono::Utc::now()
        .with_timezone(&chrono_tz::Europe::Paris)
        .date_naive();
    if to >= today {
        eprintln!("Le jour en cours ne peut pas être compacté (positions encore attendues)");
        return 2;
    }
    if let Err(err) = db::migrate(&state.pool).await {
        eprintln!("Migrations impossibles : {err}");
        return 1;
    }
    match track::compact_days(state, from, to).await {
        Ok(()) => 0,
        Err(err) => {
            eprintln!("Erreur compaction : {err}");
            1
        }
    }
}

#[tokio::main]
async fn main() {
    config::load_dotenv();
    let cfg = match Config::from_env() {
        Ok(cfg) => cfg,
        Err(err) => {
            eprintln!("Server failed to start: {err}");
            std::process::exit(1);
        }
    };

    let pool = db::create_pool(&cfg.db);
    let http = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .expect("client HTTP");
    let addr = format!("{}:{}", cfg.host, cfg.port);
    let is_prod = cfg.is_prod;

    let state: AppState = Arc::new(Inner::new(cfg, pool, http));

    // `farm-server compact-gps AAAA-MM-JJ AAAA-MM-JJ` : compacte une plage de
    // jours de l'historique GPS puis quitte (rattrapage manuel).
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some("compact-gps") {
        std::process::exit(compact_gps_command(&state, &args[2..]).await);
    }

    let (socket_layer, io) = SocketIo::builder()
        .max_payload(1_000_000)
        .with_state(state.clone())
        .build_layer();
    socket::register(&io);
    state.set_io(io);
    track::spawn_maintenance(state.clone());

    let app = build_router(state.clone(), socket_layer);

    let listener = match tokio::net::TcpListener::bind(&addr).await {
        Ok(listener) => listener,
        Err(err) => {
            eprintln!("Server failed to start: {err}");
            std::process::exit(1);
        }
    };
    println!(
        "Server running on {addr} ({})",
        if is_prod { "prod" } else { "dev" }
    );

    if let Err(err) = axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal(state.clone()))
    .await
    {
        eprintln!("Server failed to start: {err}");
    }
    // Ferme proprement les connexions MariaDB (pas d'« Aborted connection »).
    state.pool.close().await;
    println!("Serveur arrêté.");
}

/// Attend `docker stop` (SIGTERM) ou Ctrl-C, puis ferme les connexions
/// Socket.IO ; axum termine ensuite les requêtes HTTP en cours. Le serveur est
/// le PID 1 du conteneur : sans gestionnaire, le noyau ignore SIGTERM et Docker
/// le tuait (SIGKILL) au bout de 10 s.
async fn shutdown_signal(state: AppState) {
    let ctrl_c = async {
        if tokio::signal::ctrl_c().await.is_err() {
            std::future::pending::<()>().await;
        }
    };
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut sigterm) => {
                sigterm.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {}
        _ = terminate => {}
    }
    println!("Arrêt demandé : fermeture des connexions…");
    // Ferme les transports engine.io sans paquet socket.io « disconnect » :
    // navigateurs et tablettes y voient une coupure et se reconnectent seuls
    // (les points GPS non acquittés restent dans la file de la tablette).
    let close = state.io().close();
    if tokio::time::timeout(std::time::Duration::from_secs(5), close)
        .await
        .is_err()
    {
        eprintln!("Fermeture Socket.IO trop longue : abandonnée.");
    }
}
