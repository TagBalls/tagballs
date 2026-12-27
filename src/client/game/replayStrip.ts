import { SHARE_MAX_BYTES } from '../../shared/replayShares';
import { BALL_EXTRAS, BALL_EXTRAS_BEFORE_AB, DecodeBudget, DECODE_MAX, DECODE_OWN, type DecodeCap, gzipBytes, R_FRAME, R_MSG, RecReader, RecordWriter, readFrameBalls, skipFrameBalls, type RecBall } from '../../shared/replayFrame';
import { publicRecords } from '../../shared/replayPrivacy';
import { msgWork } from '../../shared/replayLimits';
import { gunzip, readHeader } from './replay';

const dec = new TextDecoder();
const AB_KEYS = BALL_EXTRAS.slice(BALL_EXTRAS_BEFORE_AB).map(([k]) => k as string);

/* does the record stream fit a viewer opening it from a link (the server's checks count the same) */
function fitsLink(raw: Uint8Array, version: number, cap: DecodeCap) {
  const r = new RecReader(raw), budget = new DecodeBudget(cap), flags = new Map<number, number>();
  try {
    while (!r.done) {
      const kind = r.u8();
      if (kind === R_FRAME) {
        r.varint();
        skipFrameBalls(r, version, flags, 255, budget);
      } else if (kind === R_MSG) {
        r.varint();
        const len = r.varint();
        budget.take(msgWork(JSON.parse(dec.decode(r.bytes(len)))));
      } else return true;
    }
  } catch {
    /* (over the budget; a damaged tail is the viewer's to judge, as before) */
    return budget.work >= 0 && budget.extras >= 0;
  }
  return true;
}

interface Outgoing {
  file: Uint8Array;
  /* the ability state was left out to make it fit */
  stripped: boolean;
  /* messages written again without what only you were sent (shared/replayPrivacy.ts publicRecords) */
  scrubbed: number;
}

interface OutLimits {
  bytes: number;
  decode: DecodeCap;
}
const SHARE_LIMITS: OutLimits = { bytes: SHARE_MAX_BYTES, decode: DECODE_MAX };
export const DOWNLOAD_LIMITS: OutLimits = { bytes: Infinity, decode: DECODE_MAX };

/* The file to share or download: `file` itself, or (only when it is past `limits` and carries ability state) the same
   records without the ability fields. A file past them even without those is returned as it is: refused as it always
   was. */
export async function outgoingReplay(file: Uint8Array, limits: OutLimits = SHARE_LIMITS): Promise<Outgoing> {
  let parts;
  try {
    parts = readHeader(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
  } catch {
    return { file, stripped: false, scrubbed: 0 };
  }
  const { header, body, version } = parts;
  let raw: Uint8Array;
  try {
    raw = await gunzip(body, DECODE_OWN.raw);
  } catch {
    return { file, stripped: false, scrubbed: 0 };
  }
  /* what only you were sent goes first (the header and every other record as written; a clean file is the same bytes,
     so sharing it again gives the same link) */
  const pub = publicRecords(raw, version);
  const scrubbed = pub?.scrubbed ?? 0;
  if (pub) {
    raw = pub.raw;
    const gz = await gzipBytes(raw);
    const out = new Uint8Array(file.byteLength - body.byteLength + gz.byteLength);
    out.set(file.subarray(0, file.byteLength - body.byteLength));
    out.set(gz, file.byteLength - body.byteLength);
    file = out;
  }
  if (header.abOff || version < 2) return { file, stripped: false, scrubbed };
  if (file.byteLength <= limits.bytes && fitsLink(raw, version, limits.decode)) return { file, stripped: false, scrubbed };
  /* the same records, frames written again without the five fields (their other numbers come back exactly: the
     codec's round trip), messages as they were, less the recorder's own ability mark */
  const r = new RecReader(raw), w = new RecordWriter(version), prev = new Map<number, Int32Array>();
  let had = false;
  try {
    while (!r.done) {
      const kind = r.u8();
      if (kind === R_FRAME) {
        const dtick = r.varint();
        const balls = readFrameBalls(r, prev, version);
        const out: RecBall[] = [];
        for (const b of balls.values()) {
          const o = b as unknown as Record<string, unknown>;
          for (const k of AB_KEYS) if (k in o) {
            had = true;
            delete o[k];
          }
          out.push(b);
        }
        w.frame(dtick, out);
      } else if (kind === R_MSG) {
        const tick = r.varint();
        const json = dec.decode(r.bytes(r.varint()));
        if (json.startsWith('{"t":"abcut"')) continue;
        w.msg(tick, json);
      } else break;
    }
  } catch {
    /* (a cut-off tail: what was read, as the viewer would play it) */
  }
  if (!had) return { file, stripped: false, scrubbed };
  const { v: _v, ...head } = header;
  const made = await w.file({ ...head, abOff: true });
  return { file: made.file, stripped: true, scrubbed };
}
