import { short } from "./context";

/** The riskiest statement in a SQL text. `rank` orders write verbs; 0 means read-only. */
export interface SqlVerdict {
  write: boolean;
  read: boolean;
  rank: number;
  verb: string;
  /** "Drops the users table in {where}." */
  what: string;
}

const NONE: SqlVerdict = { write: false, read: false, rank: 0, verb: "", what: "" };

const READ_VERBS = new Set([
  "SELECT",
  "SHOW",
  "DESCRIBE",
  "DESC",
  "TABLE",
  "VALUES",
  "PRAGMA",
  "USE",
  "SET",
  "BEGIN",
  "COMMIT",
  "ROLLBACK",
  "START",
  "END",
  "ANALYZE",
  "LISTEN",
  "FETCH",
  "DECLARE",
  "CLOSE",
  "DEALLOCATE",
  "RESET",
  "SAVEPOINT",
  "RELEASE",
  "\\D",
]);

const RANK: Record<string, number> = {
  DROP: 90,
  TRUNCATE: 85,
  DELETE: 80,
  UPDATE: 70,
  ALTER: 60,
  MERGE: 55,
  REPLACE: 55,
  RENAME: 50,
  INSERT: 40,
  COPY: 40,
  CREATE: 30,
};

const WRITE_FUNCS =
  /\b(pg_terminate_backend|pg_cancel_backend|lo_unlink|setval|pg_drop_replication_slot|dblink_exec|set_config|pg_reload_conf)\s*\(/i;

function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
}

function splitSql(sql: string): string[] {
  const out: string[] = [];
  let cur = "";
  let i = 0;
  while (i < sql.length) {
    const c = sql[i] as string;
    if (c === "'" || c === '"' || c === "`") {
      let j = i + 1;
      while (j < sql.length && sql[j] !== c) j++;
      cur += sql.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === "$") {
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i));
      if (tag) {
        const end = sql.indexOf(tag[0], i + tag[0].length);
        const stop = end === -1 ? sql.length : end + tag[0].length;
        cur += sql.slice(i, stop);
        i = stop;
        continue;
      }
    }
    if (c === ";" || (c === "\n" && /^\s*\\/.test(sql.slice(i + 1)))) {
      out.push(cur);
      cur = "";
      i++;
      continue;
    }
    cur += c;
    i++;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

const ident = (s: string | undefined): string =>
  short((s ?? "").replace(/[`"[\]();]/g, "").replace(/^only$/i, ""), 40);

function nameAfter(words: string[], from: number): string {
  let k = from;
  while (
    k < words.length &&
    /^(IF|EXISTS|NOT|ONLY|TABLE|FROM|INTO|CONCURRENTLY)$/i.test(words[k] ?? "")
  )
    k++;
  return ident(words[k]);
}

function statement(stmt: string): SqlVerdict {
  const s = stmt.replace(/^[(\s]+/, "");
  if (s.startsWith("\\")) {
    if (/^\\copy\s[\s\S]*\sfrom\s/i.test(s))
      return { write: true, read: false, rank: 40, verb: "COPY", what: "Loads rows into {where}." };
    if (/^\\i[r]?\s/i.test(s))
      return {
        write: true,
        read: false,
        rank: 30,
        verb: "\\i",
        what: "Runs a SQL file against {where}.",
      };
    return { ...NONE, read: true };
  }
  const words = s.split(/\s+/);
  const verb = (words[0] ?? "").toUpperCase();
  if (verb === "WITH" || verb === "EXPLAIN") {
    const dml = /\b(INSERT|UPDATE|DELETE|MERGE)\b/i.exec(s);
    const runs = verb === "WITH" || /\bANALY[SZ]E\b/i.test(s);
    if (dml && runs) {
      const v = (dml[1] as string).toUpperCase();
      return {
        write: true,
        read: false,
        rank: RANK[v] ?? 40,
        verb: v,
        what: `Runs ${v} against {where}.`,
      };
    }
    return { ...NONE, read: true };
  }
  if (verb === "SELECT") {
    const fn = WRITE_FUNCS.exec(s);
    if (fn)
      return {
        write: true,
        read: false,
        rank: 45,
        verb: fn[1] as string,
        what: `Calls ${fn[1]}() on {where}.`,
      };
    return { ...NONE, read: true };
  }
  if (verb === "COPY") {
    if (/\bFROM\b/i.test(s))
      return {
        write: true,
        read: false,
        rank: 40,
        verb,
        what: `Loads rows into ${ident(words[1])} in {where}.`,
      };
    return { ...NONE, read: true };
  }
  if (READ_VERBS.has(verb)) return { ...NONE, read: true };
  const noWhere = !/\bWHERE\b/i.test(s);
  switch (verb) {
    case "DROP": {
      const obj = (words[1] ?? "").toUpperCase();
      if (obj === "DATABASE")
        return {
          write: true,
          read: false,
          rank: 100,
          verb: "DROP DATABASE",
          what: "Drops {where} entirely.",
        };
      if (obj === "SCHEMA")
        return {
          write: true,
          read: false,
          rank: 95,
          verb: "DROP SCHEMA",
          what: `Drops the ${nameAfter(words, 2)} schema, and every table in it, in {where}.`,
        };
      if (obj === "TABLE")
        return {
          write: true,
          read: false,
          rank: 90,
          verb: "DROP TABLE",
          what: `Drops the ${nameAfter(words, 2)} table in {where}.`,
        };
      return {
        write: true,
        read: false,
        rank: 80,
        verb: `DROP ${obj}`,
        what: `Drops ${obj.toLowerCase()} ${nameAfter(words, 2)} in {where}.`,
      };
    }
    case "TRUNCATE":
      return {
        write: true,
        read: false,
        rank: 85,
        verb,
        what: `Empties ${nameAfter(words, 1)} (TRUNCATE) in {where}.`,
      };
    case "DELETE":
      return noWhere
        ? {
            write: true,
            read: false,
            rank: 82,
            verb,
            what: `Deletes every row in ${nameAfter(words, 1)} in {where}.`,
          }
        : {
            write: true,
            read: false,
            rank: 80,
            verb,
            what: `Deletes rows from ${nameAfter(words, 1)} in {where}.`,
          };
    case "UPDATE":
      return noWhere
        ? {
            write: true,
            read: false,
            rank: 72,
            verb,
            what: `Overwrites every row in ${nameAfter(words, 1)} in {where}.`,
          }
        : {
            write: true,
            read: false,
            rank: 70,
            verb,
            what: `Changes rows in ${nameAfter(words, 1)} in {where}.`,
          };
    case "ALTER":
      return {
        write: true,
        read: false,
        rank: 60,
        verb,
        what: `Changes the schema (ALTER ${(words[1] ?? "").toUpperCase()}) of {where}.`,
      };
    case "INSERT":
      return {
        write: true,
        read: false,
        rank: 40,
        verb,
        what: `Writes new rows into ${nameAfter(words, 1)} in {where}.`,
      };
    default:
      if (!/^[A-Z_]+$/.test(verb)) return NONE;
      return {
        write: true,
        read: false,
        rank: RANK[verb] ?? 30,
        verb,
        what: `Runs ${verb} against {where}.`,
      };
  }
}

export function classifySql(sql: string): SqlVerdict {
  let best = NONE;
  let read = false;
  for (const stmt of splitSql(stripSqlComments(sql))) {
    const v = statement(stmt);
    if (v.read) read = true;
    if (v.write && v.rank > best.rank) best = v;
  }
  return best.write ? best : { ...NONE, read };
}

export const isDestructive = (v: SqlVerdict): boolean => v.rank >= 60;

/** Heuristic for free-form strings in MCP inputs. */
export const looksLikeSql = (s: string): boolean =>
  /^\s*(\(|--|\/\*)?\s*(SELECT|WITH|INSERT|UPDATE|DELETE|DROP|TRUNCATE|ALTER|CREATE|MERGE|REPLACE|GRANT|REVOKE|COPY|SHOW|EXPLAIN|CALL|DO|VACUUM|COMMENT|RENAME)\b/i.test(
    s,
  );

// ---------------------------------------------------------------------------------------------

const REDIS_WRITES = new Set(
  "SET SETEX PSETEX SETNX MSET MSETNX DEL UNLINK EXPIRE PEXPIRE EXPIREAT PERSIST RENAME RENAMENX HSET HMSET HSETNX HDEL HINCRBY HINCRBYFLOAT LPUSH RPUSH LPUSHX RPUSHX LPOP RPOP LREM LSET LTRIM LINSERT LMOVE BLPOP BRPOP SADD SREM SPOP SMOVE ZADD ZREM ZINCRBY ZPOPMIN ZPOPMAX ZREMRANGEBYSCORE ZREMRANGEBYRANK ZREMRANGEBYLEX INCR INCRBY INCRBYFLOAT DECR DECRBY APPEND SETRANGE GETDEL GETSET GETEX XADD XDEL XTRIM XGROUP RESTORE MIGRATE MOVE COPY SWAPDB CONFIG SHUTDOWN DEBUG SCRIPT EVAL EVALSHA FCALL FUNCTION SLAVEOF REPLICAOF ACL PFADD GEOADD JSON.SET JSON.DEL".split(
    " ",
  ),
);

export function classifyRedis(cmd: string | undefined): { write: boolean; what: string } {
  const c = (cmd ?? "").toUpperCase();
  if (c === "FLUSHALL" || c === "FLUSHDB")
    return { write: true, what: `Wipes every key (${c}) in {where}.` };
  if (REDIS_WRITES.has(c)) return { write: true, what: `Changes keys (${c}) in {where}.` };
  return { write: false, what: "" };
}

const MONGO_WRITE =
  /\b(dropDatabase|drop|deleteMany|deleteOne|remove|updateMany|updateOne|update|insertMany|insertOne|insert|replaceOne|findOneAndDelete|findOneAndUpdate|findOneAndReplace|findAndModify|renameCollection|dropIndex|dropIndexes|bulkWrite)\s*\(/;

export function classifyMongo(code: string): { write: boolean; what: string } {
  const m = MONGO_WRITE.exec(code);
  if (!m) return { write: false, what: "" };
  const op = m[1] as string;
  if (op === "dropDatabase") return { write: true, what: "Drops {where} entirely." };
  if (op === "drop") return { write: true, what: "Drops a collection in {where}." };
  if (/^(delete|remove|findOneAndDelete)/.test(op))
    return { write: true, what: `Deletes documents (${op}) in {where}.` };
  return { write: true, what: `Changes documents (${op}) in {where}.` };
}

export const fillWhere = (what: string, where: string): string => what.replace("{where}", where);
