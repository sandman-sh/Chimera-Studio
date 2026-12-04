// Generated files keyed by room and revision: <root>/<room>/<revision>/model.glb and export files.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const SAFE = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_FILE = /^[A-Za-z0-9_.-]{1,120}$/;

export class FileStore {
  readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
    mkdirSync(this.root, { recursive: true });
  }

  /** Absolute path for a file; throws on anything that is not a plain safe segment. */
  path(roomId: string, bucket: string, file: string): string {
    if (!SAFE.test(roomId) || !SAFE.test(bucket) || !SAFE_FILE.test(file) || file.includes("..")) {
      throw new Error("unsafe file path");
    }
    return join(this.root, roomId, bucket, file);
  }

  write(roomId: string, bucket: string, file: string, bytes: Uint8Array) {
    const p = this.path(roomId, bucket, file);
    mkdirSync(join(this.root, roomId, bucket), { recursive: true });
    writeFileSync(p, bytes);
    return p;
  }

  read(roomId: string, bucket: string, file: string): Buffer | null {
    const p = this.path(roomId, bucket, file);
    return existsSync(p) ? readFileSync(p) : null;
  }

  /** Delete a bucket directory (used for temporary staging buckets). */
  removeBucket(roomId: string, bucket: string) {
    this.path(roomId, bucket, "x"); // validates both segments
    rmSync(join(this.root, roomId, bucket), { recursive: true, force: true });
  }
  exists(roomId: string, bucket: string, file: string) {
    return existsSync(this.path(roomId, bucket, file));
  }

  copy(roomId: string, fromBucket: string, fromFile: string, toBucket: string, toFile: string) {
    mkdirSync(join(this.root, roomId, toBucket), { recursive: true });
    copyFileSync(this.path(roomId, fromBucket, fromFile), this.path(roomId, toBucket, toFile));
  }
}
