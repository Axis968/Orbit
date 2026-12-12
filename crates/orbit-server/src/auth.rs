use super::*;
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};
use axum::http::HeaderMap;
use rand::{RngCore, rngs::OsRng};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

pub fn token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}
pub fn digest(value: &str) -> Vec<u8> {
    Sha256::digest(value.as_bytes()).to_vec()
}
pub fn hash_password(password: &str) -> Result<String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|p| p.to_string())
        .map_err(|_| anyhow::anyhow!("could not hash password"))
}
fn unauthorized() -> Error {
    Error(
        StatusCode::UNAUTHORIZED,
        "Invalid credentials or expired session",
    )
}
pub fn bearer(headers: &HeaderMap) -> Api<&str> {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        .and_then(|h| h.strip_prefix("Bearer "))
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or_else(unauthorized)
}
pub async fn account(app: &App, token: &str) -> Api<i64> {
    sqlx::query_scalar("SELECT account FROM orbit4.sessions WHERE digest=$1 AND expires>now()")
        .bind(digest(token))
        .fetch_optional(&app.db)
        .await?
        .ok_or_else(unauthorized)
}

#[derive(Deserialize)]
pub struct Credentials {
    username: String,
    password: String,
}
impl Credentials {
    fn validate(&self) -> Api<String> {
        let username = self.username.trim().to_ascii_lowercase();
        if !(3..=32).contains(&username.len())
            || !username
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_')
        {
            return Err(bad(
                "Use 3–32 letters, digits or underscores for your username",
            ));
        }
        if !(12..=256).contains(&self.password.len()) {
            return Err(bad("Use a password of 12–256 bytes"));
        }
        Ok(username)
    }
}
fn permit(app: &App) -> Api<tokio::sync::OwnedSemaphorePermit> {
    let limited = || {
        Error(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many authentication attempts. Try again shortly.",
        )
    };
    let mut budget = app.budget.lock().map_err(|_| limited())?;
    if budget.0.elapsed() >= Duration::from_secs(60) {
        *budget = (Instant::now(), 0);
    }
    if budget.1 >= 90 {
        return Err(limited());
    }
    let slot = app
        .hashing
        .clone()
        .try_acquire_owned()
        .map_err(|_| limited())?;
    budget.1 += 1;
    Ok(slot)
}
async fn issue(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, id: i64) -> Api<Json<Value>> {
    let key = token();
    sqlx::query("DELETE FROM orbit4.sessions WHERE expires<=now()")
        .execute(&mut **tx)
        .await?;
    sqlx::query("INSERT INTO orbit4.sessions(digest,account) VALUES($1,$2)")
        .bind(digest(&key))
        .bind(id)
        .execute(&mut **tx)
        .await?;
    Ok(Json(json!({"token":key})))
}
pub async fn register(State(app): State<App>, Json(input): Json<Credentials>) -> Api<Json<Value>> {
    let username = input.validate()?;
    let slot = permit(&app)?;
    let hash = tokio::task::spawn_blocking(move || {
        let _slot = slot;
        hash_password(&input.password)
    })
    .await
    .ok()
    .and_then(Result::ok)
    .ok_or(Error(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Registration failed",
    ))?;
    let mut tx = app.db.begin().await?;
    let id = sqlx::query_scalar(
        "INSERT INTO orbit4.accounts(username,password_hash) VALUES($1,$2) RETURNING id",
    )
    .bind(username)
    .bind(hash)
    .fetch_one(&mut *tx)
    .await?;
    let result = issue(&mut tx, id).await?;
    tx.commit().await?;
    Ok(result)
}
pub async fn login(State(app): State<App>, Json(input): Json<Credentials>) -> Api<Json<Value>> {
    let username = input.validate()?;
    let slot = permit(&app)?;
    let row: Option<(i64, String)> =
        sqlx::query_as("SELECT id,password_hash FROM orbit4.accounts WHERE username=$1")
            .bind(username)
            .fetch_optional(&app.db)
            .await?;
    let (id, hash) = row.unwrap_or_else(|| (0, (*app.dummy).clone()));
    let verified = tokio::task::spawn_blocking(move || {
        let _slot = slot;
        PasswordHash::new(&hash).is_ok_and(|h| {
            Argon2::default()
                .verify_password(input.password.as_bytes(), &h)
                .is_ok()
        })
    })
    .await
    .map_err(|_| unauthorized())?;
    if !verified || id == 0 {
        return Err(unauthorized());
    }
    let mut tx = app.db.begin().await?;
    let result = issue(&mut tx, id).await?;
    tx.commit().await?;
    Ok(result)
}
pub async fn me(State(app): State<App>, headers: HeaderMap) -> Api<Json<Value>> {
    let id = account(&app, bearer(&headers)?).await?;
    let name: String = sqlx::query_scalar("SELECT username FROM orbit4.accounts WHERE id=$1")
        .bind(id)
        .fetch_one(&app.db)
        .await?;
    Ok(Json(json!({"username":name})))
}
pub async fn logout(State(app): State<App>, headers: HeaderMap) -> Api<StatusCode> {
    sqlx::query("DELETE FROM orbit4.sessions WHERE digest=$1")
        .bind(digest(bearer(&headers)?))
        .execute(&app.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn passwords_use_salted_argon2id() {
        let hash = hash_password("test-only-password").unwrap();
        assert!(hash.starts_with("$argon2id$"));
        let parsed = PasswordHash::new(&hash).unwrap();
        assert!(
            Argon2::default()
                .verify_password(b"test-only-password", &parsed)
                .is_ok()
        );
        assert!(
            Argon2::default()
                .verify_password(b"wrong", &parsed)
                .is_err()
        );
    }
}
