import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { roles } from '../sounds.mjs';
import { emailAddress, fail, readJsonBody, shortText } from './http.mjs';

const derive = promisify(scrypt);
const SESSION_LIFETIME_SEC = 60 * 60 * 24 * 30;

export const hash = value => createHash('sha256').update(value).digest('hex');
export const rand = bytes => randomBytes(bytes).toString('hex');
export const same = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const scryptHash = async (password, salt) => (await derive(password, salt, 64)).toString('hex');

export function createAuthService({ config, store, sounds, smtp }) {
  const { db, stmts } = store;
  const { production, localPreview, publicOrigin, mailFrom, mailLog, dailyMailLimit = 200 } = config;
  const cookieName = localPreview ? 'chess_preview' : 'chess_session';
  const cookiePattern = new RegExp(`(?:^|;\\s*)${cookieName}=([a-f0-9]{64})(?:;|$)`);
  const sessionCookie = (value, age) =>
    `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${production || publicOrigin?.startsWith('https://') ? '; Secure' : ''}`;
  const mailDayKey = (now = Date.now()) => `mail_sent:${new Date(now + 8 * 3600_000).toISOString().slice(0, 10)}`;

  function reserveDailyMailQuota(now = Date.now()) {
    const key = mailDayKey(now);
    db.exec('BEGIN IMMEDIATE');
    try {
      const used = Number(db.prepare('SELECT value FROM app_counters WHERE name = ?').get(key)?.value || 0);
      if (used >= dailyMailLimit) {
        db.exec('ROLLBACK');
        fail(429, '今日验证码发送额度已达上限，请明天再试。');
      }
      db.prepare('INSERT INTO app_counters (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1').run(key);
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* Already rolled back. */ }
      throw error;
    }
    return key;
  }

  function releaseDailyMailQuota(key) {
    try {
      db.prepare('UPDATE app_counters SET value = max(0, value - 1) WHERE name = ?').run(key);
    } catch { /* Ignore cleanup failure. */ }
  }

  const traffic = new Map();
  function limit(key, max, ms) {
    const now = Date.now();
    const entry = traffic.get(key);
    if (!entry || entry.expires <= now) traffic.set(key, { count: 1, expires: now + ms });
    else if (entry.count >= max) fail(429, '操作太频繁，请稍后再试。');
    else entry.count++;
  }

  function startCleanupTimer() {
    const timer = setInterval(() => {
      const now = Date.now();
      for (const [key, entry] of traffic) if (entry.expires < now) traffic.delete(key);
      db.prepare('DELETE FROM sessions WHERE expires<?').run(now);
      db.prepare('DELETE FROM challenges WHERE expires<?').run(now);
      db.prepare("DELETE FROM app_counters WHERE name LIKE 'mail_sent:%' AND name < ?").run(mailDayKey(now));
    }, 10 * 60 * 1000);
    timer.unref();
    return timer;
  }

  const publicUser = (row, own = false) => row ? {
    id: row.id,
    displayName: row.display_name,
    riverName: row.river_name,
    pieces: JSON.parse(row.pieces),
    pieceFont: row.piece_font || '',
    ...(own ? { email: row.email, sounds: sounds.forUser(row.id) } : {})
  } : null;

  function currentUser(req) {
    const token = req.headers.cookie?.match(cookiePattern)?.[1];
    const session = token && stmts.sessionLookup.get(hash(token), Date.now());
    return { token, user: session ? stmts.userById.get(session.user_id) : null };
  }

  function setSession(res, user) {
    const token = rand(32);
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash(token), user.id, Date.now() + SESSION_LIFETIME_SEC * 1000);
    res.setHeader('Set-Cookie', sessionCookie(token, SESSION_LIFETIME_SEC));
  }

  function requireUser(user) {
    if (!user) fail(401, '请先登录。', 'login_required');
  }

  async function deliver(email, code, purpose = 'register') {
    const isReset = purpose === 'reset';
    if (smtp) {
      await smtp.sendMail({
        from: mailFrom,
        to: email,
        subject: isReset ? '臭棋篓子杯 · 重置密码验证码' : '臭棋篓子杯 · 邮箱验证码',
        text: isReset
          ? `你正在重置臭棋篓子杯账号密码，验证码为 ${code}，10 分钟内有效。若非本人操作，请忽略此邮件。`
          : `你的臭棋篓子杯邮箱验证码为 ${code}，10 分钟内有效。若非本人操作，可忽略此邮件。`
      });
      return;
    }
    const line = isReset
      ? `[臭棋篓子杯] 重置密码验证码 ${email}: ${code}`
      : `[臭棋篓子杯] 邮箱验证码 ${email}: ${code}`;
    mkdirSync(dirname(mailLog), { recursive: true, mode: 0o700 });
    appendFileSync(mailLog, line + '\n', { mode: 0o600 });
    console.log(line);
  }

  function assertUniqueDisplayName(displayName, excludeId = '') {
    if (stmts.userByDisplayName.get(displayName, excludeId)) {
      fail(409, '该昵称已被使用，请换一个昵称。');
    }
  }

  async function handleAuthRoute(req, res, path, { token, user, ip }) {
    const { method } = req;
    if (method === 'GET' && path === '/api/me') {
      if (!localPreview) return { user: publicUser(user, true) };
      let guest = user;
      if (!guest) {
        limit('guest:' + ip, 30, 60_000);
        const id = rand(16);
        db.prepare('INSERT INTO users (id,email,password,display_name) VALUES (?,?,?,?)')
          .run(id, `${id}@local.invalid`, '', '访客');
        guest = stmts.userById.get(id);
        setSession(res, guest);
      }
      const { email, ...profile } = publicUser(guest, true);
      return { user: profile, localPreview: true };
    }
    if (localPreview && ['/api/email-code', '/api/register', '/api/login', '/api/logout', '/api/password-reset/code', '/api/password-reset'].includes(path)) {
      fail(404, '本地预览无需登录。');
    }
    if (method === 'POST' && path === '/api/email-code') {
      const { email: raw } = await readJsonBody(req);
      const email = emailAddress(raw);
      limit('email:' + ip, 25, 15 * 60_000);
      if (stmts.userByEmail.get(email)) fail(409, '该邮箱已注册，请直接登录。');
      const now = Date.now();
      if ((stmts.challengeLookup.get(email)?.created ?? 0) > now - 60_000) fail(429, '请等待 60 秒后再发送。');
      const quotaKey = reserveDailyMailQuota(now);
      const salt = rand(24), code = String(randomInt(1_000_000)).padStart(6, '0');
      db.prepare('INSERT OR REPLACE INTO challenges VALUES (?,?,?,?,?,0)').run(email, salt, hash(salt + code), now, now + 600_000);
      try {
        await deliver(email, code);
      } catch {
        console.error('验证码邮件发送失败：请检查邮件配置。');
        releaseDailyMailQuota(quotaKey);
        db.prepare('DELETE FROM challenges WHERE email=? AND salt=?').run(email, salt);
        fail(503, '暂时无法发送验证码，请稍后重试。');
      }
      return { delivery: smtp ? 'email' : 'local', expiresIn: 600 };
    }
    if (method === 'POST' && path === '/api/register') {
      const input = await readJsonBody(req);
      const email = emailAddress(input.email);
      const displayName = shortText(input.displayName, 12, '昵称');
      if (typeof input.password !== 'string' || input.password.length < 8 || input.password.length > 128) {
        fail(400, '密码长度需为 8 至 128 个字符。');
      }
      if (stmts.userByEmail.get(email)) fail(409, '该邮箱已注册，请直接登录。');
      assertUniqueDisplayName(displayName);
      const challenge = stmts.challengeLookup.get(email);
      if (!challenge || challenge.expires < Date.now() || challenge.attempts >= 8) {
        fail(400, '请重新获取邮箱验证码。');
      }
      if (typeof input.code !== 'string' || !/^\d{6}$/.test(input.code) || !same(hash(challenge.salt + input.code), challenge.hash)) {
        db.prepare('UPDATE challenges SET attempts=attempts+1 WHERE email=?').run(email);
        fail(400, '验证码有误。');
      }
      const salt = rand(24);
      const password = salt + ':' + await scryptHash(input.password, salt);
      if (stmts.userByEmail.get(email)) fail(409, '该邮箱已注册，请直接登录。');
      assertUniqueDisplayName(displayName);
      if (stmts.challengeLookup.get(email)?.salt !== challenge.salt || challenge.expires < Date.now()) {
        fail(400, '请重新获取邮箱验证码。');
      }
      const id = rand(16);
      db.exec('BEGIN');
      try {
        db.prepare('INSERT INTO users (id,email,password,display_name) VALUES (?,?,?,?)').run(id, email, password, displayName);
        db.prepare('DELETE FROM challenges WHERE email=?').run(email);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        if (String(error?.message || '').includes('UNIQUE constraint failed')) {
          if (String(error.message).includes('display_name')) fail(409, '该昵称已被使用，请换一个昵称。');
          fail(409, '该邮箱已注册，请直接登录。');
        }
        throw error;
      }
      const account = stmts.userById.get(id);
      if (token) db.prepare('DELETE FROM sessions WHERE id=?').run(hash(token));
      setSession(res, account);
      return { user: publicUser(account, true) };
    }
    if (method === 'POST' && path === '/api/password-reset/code') {
      const { email: raw } = await readJsonBody(req);
      const email = emailAddress(raw);
      limit('reset-code:' + ip, 25, 15 * 60_000);
      if (!stmts.userByEmail.get(email)) fail(404, '该邮箱尚未注册，请先注册账号。');
      const key = `reset:${email}`;
      const now = Date.now();
      if ((stmts.challengeLookup.get(key)?.created ?? 0) > now - 60_000) fail(429, '请等待 60 秒后再发送。');
      const quotaKey = reserveDailyMailQuota(now);
      const salt = rand(24), code = String(randomInt(1_000_000)).padStart(6, '0');
      db.prepare('INSERT OR REPLACE INTO challenges VALUES (?,?,?,?,?,0)').run(key, salt, hash(salt + code), now, now + 600_000);
      try {
        await deliver(email, code, 'reset');
      } catch {
        console.error('重置密码验证码邮件发送失败：请检查邮件配置。');
        releaseDailyMailQuota(quotaKey);
        db.prepare('DELETE FROM challenges WHERE email=? AND salt=?').run(key, salt);
        fail(503, '暂时无法发送验证码，请稍后重试。');
      }
      return { delivery: smtp ? 'email' : 'local', expiresIn: 600 };
    }
    if (method === 'POST' && path === '/api/password-reset') {
      const input = await readJsonBody(req);
      const email = emailAddress(input.email);
      limit('reset-submit:' + ip, 30, 15 * 60_000);
      if (typeof input.password !== 'string' || input.password.length < 8 || input.password.length > 128) {
        fail(400, '新密码长度需为 8 至 128 个字符。');
      }
      const account = stmts.userByEmail.get(email);
      if (!account) fail(404, '该邮箱尚未注册，请先注册账号。');
      const key = `reset:${email}`;
      const challenge = stmts.challengeLookup.get(key);
      if (!challenge || challenge.expires < Date.now() || challenge.attempts >= 8) {
        fail(400, '请重新获取邮箱验证码。');
      }
      if (typeof input.code !== 'string' || !/^\d{6}$/.test(input.code) || !same(hash(challenge.salt + input.code), challenge.hash)) {
        db.prepare('UPDATE challenges SET attempts=attempts+1 WHERE email=?').run(key);
        fail(400, '验证码有误。');
      }
      const salt = rand(24);
      const password = salt + ':' + await scryptHash(input.password, salt);
      if (stmts.challengeLookup.get(key)?.salt !== challenge.salt || challenge.expires < Date.now()) {
        fail(400, '请重新获取邮箱验证码。');
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE users SET password=? WHERE id=?').run(password, account.id);
        db.prepare('DELETE FROM challenges WHERE email=?').run(key);
        db.prepare('DELETE FROM sessions WHERE user_id=?').run(account.id);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      const updated = stmts.userById.get(account.id);
      setSession(res, updated);
      return { user: publicUser(updated, true) };
    }
    if (method === 'POST' && path === '/api/login') {
      const input = await readJsonBody(req);
      const email = emailAddress(input.email);
      limit('login-ip:' + ip, 45, 15 * 60_000);
      limit('login-account:' + email, 12, 15 * 60_000);
      const account = stmts.userByEmail.get(email);
      if (typeof input.password !== 'string' || input.password.length > 128) fail(401, '邮箱或密码有误。');
      const [salt, recorded] = account?.password.split(':') ?? ['0'.repeat(48), '0'.repeat(128)];
      const candidate = await scryptHash(input.password, salt);
      if (!same(candidate, recorded) || !account) fail(401, '邮箱或密码有误。');
      if (token) db.prepare('DELETE FROM sessions WHERE id=?').run(hash(token));
      setSession(res, account);
      return { user: publicUser(account, true) };
    }
    if (method === 'POST' && path === '/api/logout') {
      if (token) db.prepare('DELETE FROM sessions WHERE id=?').run(hash(token));
      res.setHeader('Set-Cookie', sessionCookie('', 0));
      return { ok: true };
    }
    if (method === 'PATCH' && path === '/api/profile') {
      requireUser(user);
      const input = await readJsonBody(req);
      const latest = stmts.userById.get(user.id);
      const displayName = 'displayName' in input ? shortText(input.displayName, 12, '昵称') : latest.display_name;
      if (!latest.email.endsWith('@local.invalid')) {
        assertUniqueDisplayName(displayName, user.id);
      }
      const riverName = 'riverName' in input ? shortText(input.riverName, 16, '河界署名', true) : latest.river_name;
      let pieceFont = latest.piece_font || '';
      if ('pieceFont' in input) {
        const candidate = shortText(input.pieceFont, 40, '棋子字体', true);
        if (candidate && !/^[\p{L}\p{N} ._-]{1,40}$/u.test(candidate)) fail(400, '棋子字体名称包含无效字符。');
        pieceFont = candidate;
      }
      const pieces = JSON.parse(latest.pieces);
      if ('pieces' in input) {
        if (typeof input.pieces !== 'object' || !input.pieces || Array.isArray(input.pieces)) {
          fail(400, '棋子设置格式有误。');
        }
        for (const kind of roles) {
          if (!Object.hasOwn(input.pieces, kind)) continue;
          const raw = input.pieces[kind];
          const face = raw === ' ' || raw === '\u3000' ? '\u2800' : shortText(raw, 1, '棋面', true);
          if (face) pieces[kind] = face;
          else delete pieces[kind];
        }
      }
      try {
        db.prepare('UPDATE users SET display_name=?, river_name=?, pieces=?, piece_font=? WHERE id=?')
          .run(displayName, riverName, JSON.stringify(pieces), pieceFont, user.id);
      } catch (error) {
        if (String(error?.message || '').includes('UNIQUE constraint failed')) {
          fail(409, '该昵称已被使用，请换一个昵称。');
        }
        throw error;
      }
      return { user: publicUser(stmts.userById.get(user.id), true) };
    }
    return undefined;
  }

  return { currentUser, setSession, requireUser, publicUser, limit, handleAuthRoute, startCleanupTimer };
}
