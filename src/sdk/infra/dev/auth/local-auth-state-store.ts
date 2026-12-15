import { createHash, randomBytes, randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';

export const LOCAL_AUTH_STATE_API_VERSION = '2026-12-12' as const;
export const LOCAL_CHALLENGE_TTL_MS = 3 * 60 * 1000;

const SAFE_HEX_ID_PATTERN = /^[0-9a-f]{64}$/;

export interface StoredSrpChallengeRecord {
  readonly apiVersion: typeof LOCAL_AUTH_STATE_API_VERSION;
  readonly kind: 'PASSWORD_VERIFIER';
  readonly knownUser: boolean;
  readonly sub: string | null;
  readonly username: string;
  readonly srpAHex: string;
  readonly smallBHex: string;
  readonly largeBHex: string;
  readonly issuedAtMs: number;
  readonly expiresAtMs: number;
}

export type SessionChallengeKind =
  | 'NEW_PASSWORD_REQUIRED'
  | 'SOFTWARE_TOKEN_MFA'
  | 'MFA_SETUP'
  | 'MFA_SETUP_ASSOCIATED'
  | 'MFA_SETUP_VERIFIED';

export interface StoredSessionChallengeRecord {
  readonly apiVersion: typeof LOCAL_AUTH_STATE_API_VERSION;
  readonly kind: SessionChallengeKind;
  readonly sub: string;
  readonly username: string;
  readonly issuedAtMs: number;
  readonly expiresAtMs: number;
}

export type StoredChallengeRecord = StoredSrpChallengeRecord | StoredSessionChallengeRecord;

export interface StoredRefreshTokenRecord {
  readonly apiVersion: typeof LOCAL_AUTH_STATE_API_VERSION;
  readonly sub: string;
  readonly originJti: string;
  readonly authTime: number;
  readonly issuedAtMs: number;
  readonly expiresAtMs: number;
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    await fs.rename(tmpPath, filePath);
  } catch (error) {
    await fs.unlink(tmpPath).catch(() => undefined);
    throw error;
  }
}

/**
 * File-backed state store under `<poolDir>/auth/` for pending SRP/challenge
 * sessions (`challenges/<id>.json`) and live refresh tokens
 * (`refresh-tokens/<sha256>.json`).
 */
export class LocalAuthStateStore {
  async saveSrpChallenge(params: {
    readonly authDirectory: string;
    readonly knownUser: boolean;
    readonly sub: string | null;
    readonly username: string;
    readonly srpAHex: string;
    readonly smallBHex: string;
    readonly largeBHex: string;
    readonly nowMs: number;
  }): Promise<{ readonly idHex: string; readonly secretBlockBase64: string }> {
    const idBytes = randomBytes(32);
    const idHex = idBytes.toString('hex');
    const record: StoredSrpChallengeRecord = {
      apiVersion: LOCAL_AUTH_STATE_API_VERSION,
      kind: 'PASSWORD_VERIFIER',
      knownUser: params.knownUser,
      sub: params.sub,
      username: params.username,
      srpAHex: params.srpAHex,
      smallBHex: params.smallBHex,
      largeBHex: params.largeBHex,
      issuedAtMs: params.nowMs,
      expiresAtMs: params.nowMs + LOCAL_CHALLENGE_TTL_MS,
    };
    await writeJsonAtomic(this.challengePath(params.authDirectory, idHex), record);
    return {
      idHex,
      secretBlockBase64: idBytes.toString('base64'),
    };
  }

  async consumeSrpChallenge(params: {
    readonly authDirectory: string;
    readonly secretBlockBase64: string;
    readonly nowMs: number;
  }): Promise<StoredSrpChallengeRecord | null> {
    let idHex: string;
    try {
      const decoded = Buffer.from(params.secretBlockBase64, 'base64');
      if (decoded.length !== 32) {
        return null;
      }
      idHex = decoded.toString('hex');
    } catch {
      return null;
    }

    const record = await this.readAndDeleteChallenge(params.authDirectory, idHex);
    if (record === null || record.kind !== 'PASSWORD_VERIFIER') {
      return null;
    }
    if (params.nowMs > record.expiresAtMs) {
      return null;
    }
    return record;
  }

  async saveSessionChallenge(params: {
    readonly authDirectory: string;
    readonly kind: SessionChallengeKind;
    readonly sub: string;
    readonly username: string;
    readonly nowMs: number;
  }): Promise<string> {
    const sessionId = randomBytes(32).toString('hex');
    const record: StoredSessionChallengeRecord = {
      apiVersion: LOCAL_AUTH_STATE_API_VERSION,
      kind: params.kind,
      sub: params.sub,
      username: params.username,
      issuedAtMs: params.nowMs,
      expiresAtMs: params.nowMs + LOCAL_CHALLENGE_TTL_MS,
    };
    await writeJsonAtomic(this.challengePath(params.authDirectory, sessionId), record);
    return sessionId;
  }

  async readSessionChallenge(params: {
    readonly authDirectory: string;
    readonly sessionId: string;
    readonly expectedKind: SessionChallengeKind;
    readonly nowMs: number;
  }): Promise<StoredSessionChallengeRecord | null> {
    if (!SAFE_HEX_ID_PATTERN.test(params.sessionId)) {
      return null;
    }
    const filePath = this.challengePath(params.authDirectory, params.sessionId);
    let record: StoredChallengeRecord;
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      record = JSON.parse(raw) as StoredChallengeRecord;
    } catch (error) {
      if (isMissing(error)) {
        return null;
      }
      throw error;
    }
    if (params.nowMs > record.expiresAtMs) {
      await fs.unlink(filePath).catch(() => undefined);
      return null;
    }
    if (record.kind !== params.expectedKind) {
      return null;
    }
    return record;
  }

  async deleteChallenge(params: {
    readonly authDirectory: string;
    readonly sessionId: string;
  }): Promise<void> {
    if (!SAFE_HEX_ID_PATTERN.test(params.sessionId)) {
      return;
    }
    await fs.unlink(this.challengePath(params.authDirectory, params.sessionId)).catch(() => undefined);
  }

  async saveRefreshToken(params: {
    readonly authDirectory: string;
    readonly refreshToken: string;
    readonly sub: string;
    readonly originJti: string;
    readonly authTime: number;
    readonly nowMs: number;
    readonly expiresAtMs: number;
  }): Promise<void> {
    const hash = sha256Hex(params.refreshToken);
    const record: StoredRefreshTokenRecord = {
      apiVersion: LOCAL_AUTH_STATE_API_VERSION,
      sub: params.sub,
      originJti: params.originJti,
      authTime: params.authTime,
      issuedAtMs: params.nowMs,
      expiresAtMs: params.expiresAtMs,
    };
    await writeJsonAtomic(this.refreshTokenPath(params.authDirectory, hash), record);
  }

  async findRefreshToken(params: {
    readonly authDirectory: string;
    readonly refreshToken: string;
    readonly nowMs: number;
  }): Promise<StoredRefreshTokenRecord | null> {
    const hash = sha256Hex(params.refreshToken);
    const filePath = this.refreshTokenPath(params.authDirectory, hash);
    let record: StoredRefreshTokenRecord;
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      record = JSON.parse(raw) as StoredRefreshTokenRecord;
    } catch (error) {
      if (isMissing(error)) {
        return null;
      }
      throw error;
    }
    if (params.nowMs > record.expiresAtMs) {
      await fs.unlink(filePath).catch(() => undefined);
      return null;
    }
    return record;
  }

  async revokeRefreshToken(params: {
    readonly authDirectory: string;
    readonly refreshToken: string;
  }): Promise<void> {
    const hash = sha256Hex(params.refreshToken);
    await fs.unlink(this.refreshTokenPath(params.authDirectory, hash)).catch(() => undefined);
  }

  async hasLiveOriginJti(params: {
    readonly authDirectory: string;
    readonly originJti: string;
    readonly nowMs: number;
  }): Promise<boolean> {
    const dir = path.join(params.authDirectory, 'refresh-tokens');
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (isMissing(error)) {
        return false;
      }
      throw error;
    }

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name.startsWith('.')) {
        continue;
      }
      try {
        const raw = await fs.readFile(path.join(dir, entry.name), 'utf8');
        const record = JSON.parse(raw) as StoredRefreshTokenRecord;
        if (record.originJti === params.originJti && params.nowMs <= record.expiresAtMs) {
          return true;
        }
      } catch {
        // Ignore racing deletes
      }
    }
    return false;
  }

  private async readAndDeleteChallenge(
    authDirectory: string,
    idHex: string,
  ): Promise<StoredChallengeRecord | null> {
    if (!SAFE_HEX_ID_PATTERN.test(idHex)) {
      return null;
    }
    const filePath = this.challengePath(authDirectory, idHex);
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      await fs.unlink(filePath).catch(() => undefined);
      return JSON.parse(raw) as StoredChallengeRecord;
    } catch (error) {
      if (isMissing(error)) {
        return null;
      }
      throw error;
    }
  }

  private challengePath(authDirectory: string, idHex: string): string {
    return path.join(authDirectory, 'challenges', `${idHex}.json`);
  }

  private refreshTokenPath(authDirectory: string, hashHex: string): string {
    return path.join(authDirectory, 'refresh-tokens', `${hashHex}.json`);
  }
}
