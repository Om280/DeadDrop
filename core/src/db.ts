import { DatabaseSync } from 'node:sqlite'

/** Forward-only migrations. Never edit a shipped entry; append a new one. */
const MIGRATIONS: string[] = [
  `
  create table folders(
    id integer primary key,
    path text not null unique collate nocase,
    added_at integer not null,
    last_scan_at integer
  );
  create table exclusions(
    id integer primary key,
    folder_id integer references folders(id) on delete cascade,
    pattern text not null
  );
  create table documents(
    id integer primary key,
    folder_id integer not null references folders(id) on delete cascade,
    path text not null unique collate nocase,
    name text not null,
    ext text not null,
    family text not null,
    mime text not null,
    size integer not null,
    created_at integer,
    modified_at integer not null,
    indexed_at integer,
    hash text,
    status text not null default 'pending',   -- pending | indexed | skipped | error
    error text,
    chunk_count integer not null default 0,
    page_count integer,
    meta_json text
  );
  create index documents_folder on documents(folder_id);
  create index documents_hash on documents(hash);
  create table chunks(
    id integer primary key,
    document_id integer not null references documents(id) on delete cascade,
    ordinal integer not null,
    content text not null,
    page integer,
    heading text,
    source text not null check(source in ('text','ocr')),
    vector blob,          -- Float32 little-endian, unit length
    model_id text
  );
  create index chunks_document on chunks(document_id);
  create index chunks_unembedded on chunks(id) where vector is null;
  -- 'tokenchars' keeps Newton-Raphson and BACSE_103 as single tokens; porter matches sorting/sort.
  create virtual table chunks_fts using fts5(content, heading, content='chunks', content_rowid='id',
    tokenize="porter unicode61 remove_diacritics 2 tokenchars '-_'");
  create trigger chunks_ai after insert on chunks begin
    insert into chunks_fts(rowid, content, heading) values (new.id, new.content, coalesce(new.heading, ''));
  end;
  create trigger chunks_ad after delete on chunks begin
    insert into chunks_fts(chunks_fts, rowid, content, heading) values ('delete', old.id, old.content, coalesce(old.heading, ''));
  end;
  create virtual table names_fts using fts5(name, content='documents', content_rowid='id', tokenize='trigram');
  create trigger documents_ai after insert on documents begin
    insert into names_fts(rowid, name) values (new.id, new.name);
  end;
  create trigger documents_ad after delete on documents begin
    insert into names_fts(names_fts, rowid, name) values ('delete', old.id, old.name);
  end;
  create trigger documents_au after update of name on documents begin
    insert into names_fts(names_fts, rowid, name) values ('delete', old.id, old.name);
    insert into names_fts(rowid, name) values (new.id, new.name);
  end;
  create table search_history(id integer primary key, query text not null, searched_at integer not null, result_count integer);
  create table settings(key text primary key, value text not null);
  `,
  // 2: index statistics kept by triggers, so status() never scans whole tables and the numbers
  //    are committed in the same transaction as the rows they count (survives restarts).
  `
  create table stats(key text primary key, n integer not null);
  insert into stats(key, n) values
    ('documents', (select count(*) from documents)),
    ('indexed', (select count(*) from documents where status = 'indexed')),
    ('skipped', (select count(*) from documents where status = 'skipped')),
    ('errors', (select count(*) from documents where status = 'error')),
    ('chunks', (select count(*) from chunks)),
    ('embedded', (select count(*) from chunks where vector is not null));
  create trigger stats_doc_ai after insert on documents begin
    update stats set n = n + 1 where key = 'documents' or key = case new.status when 'indexed' then 'indexed' when 'skipped' then 'skipped' when 'error' then 'errors' end;
  end;
  create trigger stats_doc_ad after delete on documents begin
    update stats set n = n - 1 where key = 'documents' or key = case old.status when 'indexed' then 'indexed' when 'skipped' then 'skipped' when 'error' then 'errors' end;
  end;
  create trigger stats_doc_au after update of status on documents when old.status is not new.status begin
    update stats set n = n - 1 where key = case old.status when 'indexed' then 'indexed' when 'skipped' then 'skipped' when 'error' then 'errors' end;
    update stats set n = n + 1 where key = case new.status when 'indexed' then 'indexed' when 'skipped' then 'skipped' when 'error' then 'errors' end;
  end;
  create trigger stats_chunk_ai after insert on chunks begin
    update stats set n = n + 1 where key = 'chunks';
    update stats set n = n + 1 where key = 'embedded' and new.vector is not null;
  end;
  create trigger stats_chunk_ad after delete on chunks begin
    update stats set n = n - 1 where key = 'chunks';
    update stats set n = n - 1 where key = 'embedded' and old.vector is not null;
  end;
  create trigger stats_chunk_au after update of vector on chunks begin
    update stats set n = n + (new.vector is not null) - (old.vector is not null) where key = 'embedded';
  end;
  `,
  // 3: file catalogue. documents now holds every file; status 'pending' is catalogued but not yet read,
  //    'listed' is a format found by name and details only. uid never changes or gets reused, unlike id.
  `
  alter table documents add column uid text;
  alter table documents add column file_id text;
  update documents set uid = lower(hex(randomblob(16)));
  create unique index documents_uid on documents(uid);
  create index documents_name on documents(name collate nocase);
  create index documents_modified on documents(modified_at);
  create index documents_created on documents(created_at);
  create index documents_family on documents(family, modified_at);
  create index documents_ext on documents(ext, modified_at);
  -- Whole words of file names: the vocabulary that fuzzy search corrects against.
  create virtual table name_words using fts5(name, content='documents', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
  insert into name_words(name_words) values ('rebuild');
  create virtual table name_vocab using fts5vocab(name_words, 'row');
  create trigger words_ai after insert on documents begin
    insert into name_words(rowid, name) values (new.id, new.name);
  end;
  create trigger words_ad after delete on documents begin
    insert into name_words(name_words, rowid, name) values ('delete', old.id, old.name);
  end;
  create trigger words_au after update of name on documents begin
    insert into name_words(name_words, rowid, name) values ('delete', old.id, old.name);
    insert into name_words(rowid, name) values (new.id, new.name);
  end;
  `,
  // 4: recognised text. ocr_key is 'model:content hash' once recognition ran, whatever it found; ocr_regions
  //    keeps each line with its place in the original. Recognised passages are chunks with source 'ocr'.
  `
  alter table documents add column needs_ocr integer not null default 0;
  alter table documents add column ocr_key text;
  alter table documents add column ocr_error text;
  create index documents_ocr on documents(id) where needs_ocr = 1;
  create table ocr_regions(
    id integer primary key,
    document_id integer not null references documents(id) on delete cascade,
    page integer not null,
    ordinal integer not null,
    text text not null,
    confidence real not null,
    quad text not null,            -- JSON [x,y × 4], clockwise from top left, in source pixels (PDF: page units)
    page_width real not null,
    page_height real not null
  );
  create index ocr_regions_document on ocr_regions(document_id, page, ordinal);
  update documents set status = 'pending' where status = 'listed' and ext in ('webp', 'bmp', 'gif');
  update documents set needs_ocr = 1, error = 'Waiting for text recognition' where status = 'skipped' and hash is not null and (family = 'image' or error like 'Scanned PDF%');
  update documents set needs_ocr = 1 where ext = 'pdf' and status = 'indexed' and json_extract(meta_json, '$.textPages') < page_count;
  `,
  // 5: pictures as vectors, in a space of their own. A row counts only while its hash is the document's.
  `
  create table visual_vectors(
    document_id integer primary key references documents(id) on delete cascade,
    model_id text not null,
    hash text not null,
    dims integer not null,
    vector blob,                   -- Float32 little-endian, unit length; null until it could be read
    error text,
    tries integer not null default 0
  );
  create index visual_vectors_model on visual_vectors(model_id) where vector is not null;
  `,
]

export type Stats = { documents: number; indexed: number; skipped: number; errors: number; chunks: number; embedded: number }

export function readStats(db: DatabaseSync): Stats {
  const out = { documents: 0, indexed: 0, skipped: 0, errors: 0, chunks: 0, embedded: 0 }
  for (const r of db.prepare('select key, n from stats').all() as { key: keyof Stats; n: number }[]) out[r.key] = r.n
  return out
}

/** The same numbers computed the slow way; used by tests and the startup self-check. */
export function countStats(db: DatabaseSync): Stats {
  const c = (sql: string) => (db.prepare(sql).get() as { n: number }).n
  return {
    documents: c('select count(*) n from documents'),
    indexed: c("select count(*) n from documents where status = 'indexed'"),
    skipped: c("select count(*) n from documents where status = 'skipped'"),
    errors: c("select count(*) n from documents where status = 'error'"),
    chunks: c('select count(*) n from chunks'),
    embedded: c('select count(*) n from chunks where vector is not null'),
  }
}

/**
 * After deleting user content: merge FTS segments so removed terms leave the index, then
 * checkpoint and truncate the WAL so no old page copies remain beside the database.
 * With secure_delete on, freed pages are zeroed rather than left readable.
 */
export function purgeDeleted(db: DatabaseSync): void {
  db.exec("insert into chunks_fts(chunks_fts) values ('optimize'); insert into names_fts(names_fts) values ('optimize'); insert into name_words(name_words) values ('optimize');")
  db.exec('pragma wal_checkpoint(TRUNCATE)')
}

export type Db = DatabaseSync

export function openDb(path: string): Db {
  const db = new DatabaseSync(path)
  // secure_delete zeroes freed pages, so text from removed files does not linger in the file.
  db.exec('pragma journal_mode = wal; pragma foreign_keys = on; pragma synchronous = normal; pragma busy_timeout = 5000; pragma secure_delete = on;')
  db.exec('create table if not exists schema_migrations(version integer primary key, applied_at integer not null)')
  const row = db.prepare('select max(version) v from schema_migrations').get() as { v: number | null }
  for (let v = (row.v ?? 0) + 1; v <= MIGRATIONS.length; v++) {
    tx(db, () => {
      db.exec(MIGRATIONS[v - 1])
      db.prepare('insert into schema_migrations values (?, ?)').run(v, Date.now())
    })
  }
  // Self-check: if the cached counters ever drift (e.g. a database edited by hand), rebuild them.
  const cached = readStats(db)
  const actual = countStats(db)
  if (Object.keys(actual).some((k) => cached[k as keyof Stats] !== actual[k as keyof Stats])) {
    tx(db, () => {
      for (const [k, n] of Object.entries(actual)) db.prepare('insert or replace into stats(key, n) values (?, ?)').run(k, n)
    })
  }
  return db
}

/** Runs fn in a transaction; rolls back on throw. */
export function tx<T>(db: Db, fn: () => T): T {
  db.exec('begin')
  try {
    const r = fn()
    db.exec('commit')
    return r
  } catch (e) {
    db.exec('rollback')
    throw e
  }
}

export const toBlob = (v: Float32Array) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
export const fromBlob = (b: Uint8Array) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
