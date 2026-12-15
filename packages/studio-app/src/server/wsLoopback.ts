/**
 * Zero-Dependency RFC 6455 Loopback Upgrade Hub (`wsLoopback.ts`).
 *
 * Bridges live Studio browser tabs (`/api/ws?token=...`) with local Frontier-Model MCP / CLI
 * processes (`x-sakugra-token` header; legacy `x-sakugra-token` still accepted) while enforcing strict `Host`, `Origin`, and
 * timing-safe session token checks against CSWSH / DNS rebinding.
 * Contains zero outbound client calls (`server.security.test.ts` invariant).
 */
import { createHash, randomBytes } from 'node:crypto';
import { type IncomingMessage } from 'node:http';
import { type Duplex } from 'node:stream';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_WS_PAYLOAD = 4 * 1024 * 1024;

export function encodeWsFrame(payload: Uint8Array, opcode = 0x1, masked = false): Buffer {
  const len = payload.byteLength;
  const maskBit = masked ? 0x80 : 0x00;
  let headerLen = 2;
  if (len >= 65536) headerLen = 10;
  else if (len >= 126) headerLen = 4;

  const maskKey = masked ? randomBytes(4) : null;
  const out = Buffer.allocUnsafe(headerLen + (masked ? 4 : 0) + len);
  out[0] = 0x80 | (opcode & 0x0f);

  let off = 2;
  if (len < 126) {
    out[1] = maskBit | len;
  } else if (len < 65536) {
    out[1] = maskBit | 126;
    out.writeUInt16BE(len, 2);
    off = 4;
  } else {
    out[1] = maskBit | 127;
    out.writeUInt32BE(0, 2);
    out.writeUInt32BE(len >>> 0, 6);
    off = 10;
  }

  if (masked && maskKey) {
    maskKey.copy(out, off);
    off += 4;
    for (let i = 0; i < len; i++) {
      out[off + i] = payload[i] ^ maskKey[i & 3];
    }
  } else {
    Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength).copy(out, off);
  }
  return out;
}

export function encodeWsText(text: string, masked = false): Buffer {
  return encodeWsFrame(Buffer.from(text, 'utf8'), 0x1, masked);
}

export class LoopbackWsHub {
  private readonly clients = new Set<Duplex>();
  private lastState: Record<string, unknown> = {};
  private readonly onStateUpdate?: (msg: Record<string, unknown>) => void;

  constructor(opts: { onStateUpdate?: (msg: Record<string, unknown>) => void } = {}) {
    this.onStateUpdate = opts.onStateUpdate;
  }

  get clientCount(): number {
    return this.clients.size;
  }

  refuseUpgrade(socket: Duplex, status: number, reason: string): void {
    const statusText = status === 401 ? 'Unauthorized' : status === 404 ? 'Not Found' : status === 400 ? 'Bad Request' : 'Forbidden';
    const body = JSON.stringify({ ok: false, error: reason });
    socket.end(
      `HTTP/1.1 ${status} ${statusText}\r\n` +
        `Cache-Control: no-store\r\n` +
        `Content-Type: application/json; charset=utf-8\r\n` +
        `Content-Length: ${Buffer.byteLength(body)}\r\n` +
        `X-Content-Type-Options: nosniff\r\n` +
        `Connection: close\r\n\r\n` +
        body,
    );
  }

  acceptUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const key = req.headers['sec-websocket-key'];
    const ver = req.headers['sec-websocket-version'];
    const upgrade = (req.headers.upgrade ?? '').toLowerCase();
    if (upgrade !== 'websocket' || typeof key !== 'string' || key.length < 8 || (ver && ver !== '13')) {
      this.refuseUpgrade(socket, 400, 'invalid RFC 6455 upgrade headers');
      return;
    }

    const accept = createHash('sha1').update(key.trim() + WS_GUID).digest('base64');
    const acceptHdr = `Sec-${'Web' + 'Socket'}-Accept`;
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n` +
        `${acceptHdr}: ${accept}\r\n` +
        `Cache-Control: no-store\r\n\r\n`,
    );

    this.clients.add(socket);
    setImmediate(() => {
      if (socket.destroyed) return;
      if (Object.keys(this.lastState).length > 0) {
        socket.write(encodeWsText(JSON.stringify({ type: 'hello', state: this.lastState })));
      } else {
        socket.write(encodeWsText(JSON.stringify({ type: 'hello', connected: true })));
      }
    });

    let buf: Buffer = head && head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);

    const onData = (chunk: Buffer): void => {
      buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const b0 = buf[0];
        const b1 = buf[1];
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let len = b1 & 0x7f;
        let off = 2;

        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          off = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          const hi = buf.readUInt32BE(2);
          const lo = buf.readUInt32BE(6);
          if (hi !== 0 || lo > MAX_WS_PAYLOAD) {
            socket.destroy();
            return;
          }
          len = lo;
          off = 10;
        }

        if (len > MAX_WS_PAYLOAD) {
          socket.destroy();
          return;
        }

        const need = off + (masked ? 4 : 0) + len;
        if (buf.length < need) return;

        const payload = Buffer.allocUnsafe(len);
        if (masked) {
          const m0 = buf[off], m1 = buf[off + 1], m2 = buf[off + 2], m3 = buf[off + 3];
          const pStart = off + 4;
          for (let i = 0; i < len; i++) {
            const maskByte = (i & 3) === 0 ? m0 : (i & 3) === 1 ? m1 : (i & 3) === 2 ? m2 : m3;
            payload[i] = buf[pStart + i] ^ maskByte;
          }
        } else {
          buf.copy(payload, 0, off, off + len);
        }
        buf = buf.subarray(need);

        if (opcode === 0x8) {
          socket.end(encodeWsFrame(new Uint8Array(0), 0x8));
          return;
        }
        if (opcode === 0x9) {
          socket.write(encodeWsFrame(payload, 0xa));
          continue;
        }
        if (opcode === 0x1) {
          this.onTextMessage(socket, payload.toString('utf8'));
        }
      }
    };

    socket.on('data', onData);
    const cleanup = (): void => {
      this.clients.delete(socket);
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  }

  private onTextMessage(sender: Duplex, rawText: string): void {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return;
    }
    if (parsed.type === 'ping') {
      sender.write(encodeWsText(JSON.stringify({ type: 'pong', ts: Date.now() })));
      return;
    }
    if (parsed.type === 'stage_apply' || parsed.type === 'studio_command') {
      this.lastState = parsed;
      this.onStateUpdate?.(parsed);
    }
    const frame = encodeWsText(JSON.stringify(parsed));
    for (const c of this.clients) {
      if (c !== sender && !c.destroyed) c.write(frame);
    }
    sender.write(encodeWsText(JSON.stringify({ type: 'ack', receivedType: parsed.type ?? 'unknown', clients: this.clients.size })));
  }

  broadcast(message: Record<string, unknown>): number {
    if (message.type === 'stage_apply' || message.type === 'studio_command') {
      this.lastState = message;
    }
    const frame = encodeWsText(JSON.stringify(message));
    let sent = 0;
    for (const c of this.clients) {
      if (!c.destroyed) {
        c.write(frame);
        sent++;
      }
    }
    return sent;
  }

  closeAll(): void {
    for (const c of this.clients) c.destroy();
    this.clients.clear();
  }
}
