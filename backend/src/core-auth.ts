import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { GetCommand, TransactWriteCommand, UpdateCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { CoreError } from './core-store.js';

const sessionSeconds = 8 * 60 * 60;
const cookieName = 'ecoclass_session';
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const passwordOptions = { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };

type Headers = Record<string, string | undefined>;
type Admin = { username: string; passwordSalt: string; passwordHash: string };
type Session = { username: string; expiresAt: string; ttlEpochSeconds: number; revokedAt?: string };
type Login = { username: string; password: string };

export function adminKey(environment: string) {
  return { PK: `ENV#${environment}`, SK: 'AUTH#ADMIN' };
}

export function sessionKey(token: string) {
  return { PK: 'SESSION#' + createHash('sha256').update(token).digest('base64url') };
}

function passwordHash(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFC'), salt, 32, passwordOptions, (error, hash) => {
      if (error) reject(error);
      else resolve(hash);
    });
  });
}

export async function createAdminRecord(username: string, password: string): Promise<Admin> {
  if (!username.trim() || username.length > 256 || !password || Buffer.byteLength(password) > 1024) {
    throw new Error('Tên đăng nhập hoặc mật khẩu không hợp lệ.');
  }
  const salt = randomBytes(24);
  return {
    username,
    passwordSalt: salt.toString('base64url'),
    passwordHash: (await passwordHash(password, salt)).toString('base64url'),
  };
}

function sameToken(left: string | undefined, right: string) {
  return !!left && tokenPattern.test(left) && timingSafeEqual(Buffer.from(left), Buffer.from(right));
}

function csrfToken(token: string) {
  return createHmac('sha256', Buffer.from(token, 'base64url')).update('ecoclass:csrf:v1').digest('base64url');
}

function cookieToken(headers: Headers) {
  const matches = (headers.cookie ?? '').split(';').map((part) => part.trim())
    .filter((part) => part.startsWith(cookieName + '='));
  const token = matches[0]?.slice(cookieName.length + 1);
  return matches.length === 1 && token && tokenPattern.test(token) ? token : undefined;
}

function sessionCookie(token: string, seconds: number) {
  return `${cookieName}=${token}; Path=/api/v1; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Strict`;
}

export class CoreAuth {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly configTable: string,
    private readonly sessionsTable: string,
    private readonly environment: string,
    private readonly expectedOrigin: string,
    private readonly clock = () => new Date(),
  ) {}

  private verifyOrigin(headers: Headers) {
    if (!this.expectedOrigin || headers.origin !== this.expectedOrigin) {
      throw new CoreError(403, 'ORIGIN_FORBIDDEN', 'Origin không được phép.');
    }
  }

  private async session(headers: Headers) {
    const token = cookieToken(headers);
    if (!token) throw new CoreError(401, 'SESSION_REQUIRED', 'Cần đăng nhập.');
    const { Item } = await this.client.send(new GetCommand({
      TableName: this.sessionsTable, Key: sessionKey(token), ConsistentRead: true,
    }));
    const session = Item as Session | undefined;
    if (!session || session.revokedAt || !(Date.parse(session.expiresAt) > this.clock().getTime())) {
      throw new CoreError(401, 'SESSION_REQUIRED', 'Phiên đăng nhập không còn hiệu lực.');
    }
    return { token, session, csrf: csrfToken(token) };
  }

  private verifyChange(headers: Headers, csrf: string) {
    this.verifyOrigin(headers);
    if (!sameToken(headers['x-csrf-token'], csrf)) {
      throw new CoreError(403, 'CSRF_FORBIDDEN', 'CSRF token không hợp lệ.');
    }
  }

  async authorize(headers: Headers, method: string) {
    const auth = await this.session(headers);
    if (method !== 'GET') this.verifyChange(headers, auth.csrf);
    return auth.session.username;
  }

  private async login(headers: Headers, body: Login, correlationId: string) {
    this.verifyOrigin(headers);
    const { Item } = await this.client.send(new GetCommand({
      TableName: this.configTable, Key: adminKey(this.environment), ConsistentRead: true,
    }));
    const admin = Item as Admin | undefined;
    const salt = admin ? Buffer.from(admin.passwordSalt, 'base64url') : Buffer.alloc(24);
    const expected = admin ? Buffer.from(admin.passwordHash, 'base64url') : Buffer.alloc(32);
    const passwordInRange = Buffer.byteLength(body.password) <= 1024;
    const hash = await passwordHash(passwordInRange ? body.password : '', salt);
    const validHash = expected.length === hash.length && timingSafeEqual(hash, expected);
    if (!admin || body.username !== admin.username || !passwordInRange || !validHash) {
      throw new CoreError(401, 'INVALID_CREDENTIALS', 'Thông tin đăng nhập không hợp lệ.');
    }
    const token = randomBytes(32).toString('base64url');
    const expiry = this.clock().getTime() + sessionSeconds * 1000;
    const session: Session = {
      username: admin.username, expiresAt: new Date(expiry).toISOString(), ttlEpochSeconds: Math.ceil(expiry / 1000),
    };
    const issue = {
      TableName: this.sessionsTable, Item: { ...sessionKey(token), ...session },
      ConditionExpression: 'attribute_not_exists(PK)',
    };
    const previousToken = cookieToken(headers);
    const previousKey = previousToken && sessionKey(previousToken);
    const previous = previousKey && (await this.client.send(new GetCommand({
      TableName: this.sessionsTable, Key: previousKey, ConsistentRead: true,
    }))).Item as Session | undefined;
    const now = this.clock().toISOString();
    try {
      await this.client.send(new TransactWriteCommand({
        TransactItems: [{ Put: issue }, ...(previousKey && previous && !previous.revokedAt && previous.expiresAt > now
          ? [{ Update: {
            TableName: this.sessionsTable, Key: previousKey,
            UpdateExpression: 'SET revokedAt = :now',
            ConditionExpression: 'attribute_exists(PK) AND attribute_not_exists(revokedAt)',
            ExpressionAttributeValues: { ':now': now },
          } }] : [])],
      }));
    } catch (error) {
      if (error instanceof Error && error.name === 'TransactionCanceledException'
        && (error as Error & { CancellationReasons?: { Code?: string }[] }).CancellationReasons
          ?.some(({ Code }) => Code === 'ConditionalCheckFailed')) {
        throw new CoreError(409, 'SESSION_CHANGED', 'Phiên vừa thay đổi. Hãy đăng nhập lại.');
      }
      throw error;
    }
    return {
      data: { username: session.username, expiresAt: session.expiresAt, csrfToken: csrfToken(token), correlationId },
      headers: { 'Set-Cookie': sessionCookie(token, sessionSeconds) },
    };
  }

  async handle(operation: 'login' | 'getSession' | 'logout', headers: Headers, correlationId: string, body: unknown) {
    if (operation === 'login') return this.login(headers, body as Login, correlationId);
    const { token, session, csrf } = await this.session(headers);
    if (operation === 'getSession') {
      return { data: { username: session.username, expiresAt: session.expiresAt, csrfToken: csrf, correlationId } };
    }
    this.verifyChange(headers, csrf);
    try {
      await this.client.send(new UpdateCommand({
        TableName: this.sessionsTable, Key: sessionKey(token),
        UpdateExpression: 'SET revokedAt = :now',
        ConditionExpression: 'attribute_exists(PK) AND attribute_not_exists(revokedAt) AND expiresAt > :now',
        ExpressionAttributeValues: { ':now': this.clock().toISOString() },
      }));
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') {
        throw new CoreError(401, 'SESSION_REQUIRED', 'Phiên đăng nhập không còn hiệu lực.');
      }
      throw error;
    }
    return { headers: { 'Set-Cookie': sessionCookie('', 0) } };
  }
}
