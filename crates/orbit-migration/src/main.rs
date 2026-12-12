use anyhow::{Context, Result, bail, ensure};
use rusqlite::{Connection, OpenFlags, types::Value};
use sqlx::{Connection as _, PgConnection, Row};
use std::{env, path::Path};

fn ident(name: &str) -> Result<String> {
    ensure!(
        !name.is_empty() && name.len() <= 63,
        "unsupported identifier length"
    );
    Ok(format!("\"{}\"", name.replace('"', "\"\"")))
}

fn pg_type(kind: &str) -> Result<&'static str> {
    match kind.to_ascii_uppercase().as_str() {
        "INTEGER" => Ok("bigint"),
        "TEXT" => Ok("text"),
        "BLOB" => Ok("bytea"),
        "REAL" => Ok("double precision"),
        _ => bail!("unsupported SQLite type: {kind}"),
    }
}

fn open_snapshot(path: &Path) -> Result<Connection> {
    let source = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    source.execute_batch("PRAGMA trusted_schema=OFF; BEGIN")?;
    let integrity: String = source.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
    ensure!(integrity == "ok", "SQLite integrity check failed");
    ensure!(
        !source.prepare("PRAGMA foreign_key_check")?.exists([])?,
        "invalid source foreign keys"
    );
    let versions = source
        .prepare("SELECT version FROM schema_migrations ORDER BY version")?
        .query_map([], |row| row.get::<_, i64>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    ensure!(
        versions == (1..=16).collect::<Vec<_>>(),
        "expected Orbit SQLite migrations 1 through 16"
    );
    Ok(source)
}

async fn import(source: &Connection, target: &mut PgConnection) -> Result<(usize, u64)> {
    let mut tx = target.begin().await?;
    sqlx::query("CREATE SCHEMA orbit3_stage")
        .execute(&mut *tx)
        .await?;
    sqlx::query("REVOKE ALL ON SCHEMA orbit3_stage FROM PUBLIC")
        .execute(&mut *tx)
        .await?;
    sqlx::query("CREATE TABLE orbit3_stage._source_schema(kind text, name text, owner_table text, ddl text)").execute(&mut *tx).await?;
    let mut objects =
        source.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY name")?;
    let mut objects = objects.query([])?;
    let mut tables = Vec::new();
    while let Some(row) = objects.next()? {
        let kind: String = row.get(0)?;
        let name: String = row.get(1)?;
        sqlx::query("INSERT INTO orbit3_stage._source_schema VALUES ($1,$2,$3,$4)")
            .bind(&kind)
            .bind(&name)
            .bind(row.get::<_, String>(2)?)
            .bind(row.get::<_, Option<String>>(3)?)
            .execute(&mut *tx)
            .await?;
        if kind == "table" {
            tables.push(name);
        }
    }
    let mut total = 0;
    for table in &tables {
        let name = ident(table)?;
        let mut columns = Vec::new();
        let mut info =
            source.prepare("SELECT name,type,hidden FROM pragma_table_xinfo(?) ORDER BY cid")?;
        let mut info = info.query([table])?;
        while let Some(row) = info.next()? {
            ensure!(
                row.get::<_, i64>(2)? == 0,
                "unsupported hidden column in {table}"
            );
            let column: String = row.get(0)?;
            let kind = match (table.as_str(), column.as_str()) {
                ("sqlite_sequence", "name") => "text",
                ("sqlite_sequence", "seq") => "bigint",
                _ => pg_type(&row.get::<_, String>(1)?)?,
            };
            columns.push((ident(&column)?, kind));
        }
        let defs = columns
            .iter()
            .map(|(n, k)| format!("{n} {k}"))
            .collect::<Vec<_>>()
            .join(",");
        let names = columns
            .iter()
            .map(|(n, _)| n.as_str())
            .collect::<Vec<_>>()
            .join(",");
        let slots = (1..=columns.len())
            .map(|i| format!("${}", i))
            .collect::<Vec<_>>()
            .join(",");
        sqlx::query(&format!("CREATE TABLE orbit3_stage.{name} ({defs})"))
            .execute(&mut *tx)
            .await?;
        let insert =
            format!("INSERT INTO orbit3_stage.{name} ({names}) VALUES ({slots}) RETURNING {names}");
        let mut statement = source.prepare(&format!("SELECT {names} FROM {name}"))?;
        let mut rows = statement.query([])?;
        while let Some(row) = rows.next()? {
            let mut query = sqlx::query(&insert);
            let mut original = Vec::with_capacity(columns.len());
            for (i, (column, kind)) in columns.iter().enumerate() {
                let value: Value = row.get(i)?;
                query = match (&value, *kind) {
                    (Value::Integer(n), "bigint") => query.bind(*n),
                    (Value::Text(s), "text") => query.bind(s.clone()),
                    (Value::Blob(b), "bytea") => query.bind(b.clone()),
                    (Value::Real(n), "double precision") => query.bind(*n),
                    (Value::Null, "bigint") => query.bind(None::<i64>),
                    (Value::Null, "text") => query.bind(None::<String>),
                    (Value::Null, "bytea") => query.bind(None::<Vec<u8>>),
                    (Value::Null, "double precision") => query.bind(None::<f64>),
                    _ => bail!("incompatible value in {table}.{column}"),
                };
                original.push(value);
            }
            let saved = query
                .fetch_one(&mut *tx)
                .await
                .with_context(|| format!("writing table {table}"))?;
            for (i, (_, kind)) in columns.iter().enumerate() {
                let returned = match *kind {
                    "bigint" => saved.try_get::<Option<i64>, _>(i)?.map(Value::Integer),
                    "text" => saved.try_get::<Option<String>, _>(i)?.map(Value::Text),
                    "bytea" => saved.try_get::<Option<Vec<u8>>, _>(i)?.map(Value::Blob),
                    "double precision" => saved.try_get::<Option<f64>, _>(i)?.map(Value::Real),
                    _ => unreachable!(),
                };
                ensure!(
                    returned.unwrap_or(Value::Null) == original[i],
                    "verification failed for {table}"
                );
            }
            total += 1;
        }
    }
    tx.commit().await?;
    Ok((tables.len(), total))
}

#[tokio::main]
async fn main() -> Result<()> {
    let mut args = env::args_os().skip(1);
    let path = args
        .next()
        .context("usage: orbit-migration BACKUP.sqlite (set DATABASE_URL)")?;
    ensure!(args.next().is_none(), "unexpected arguments");
    let source = open_snapshot(Path::new(&path))?;
    let mut target = PgConnection::connect(&env::var("DATABASE_URL")?).await?;
    let (tables, rows) = import(&source, &mut target).await?;
    println!("Verified {rows} rows in {tables} tables. Committed schema orbit3_stage.");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn types_and_identifiers_are_lossless_or_rejected() {
        assert_eq!(ident("a\"b").unwrap(), "\"a\"\"b\"");
        assert!(ident(&"x".repeat(64)).is_err());
        assert_eq!(pg_type("blob").unwrap(), "bytea");
        assert!(pg_type("decimal").is_err());
    }
}
