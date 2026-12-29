import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_CHUNK_SIZE,
  UploadError,
  cancelUploadSession,
  completeUploadSession,
  initUploadSession,
  saveUploadChunk,
} from './uploads';
import { deleteProject, getUploadSession } from './db';

const SAMPLE_VIDEO = path.resolve('./data/samples/forever_himalaya_sample.mp4');

test('initUploadSession rejects unsupported file formats with HTTP 415', () => {
  assert.throws(
    () =>
      initUploadSession({
        filename: 'document.pdf',
        fileSize: 1024,
      }),
    (err: unknown) => {
      assert.ok(err instanceof UploadError);
      assert.equal(err.httpStatus, 415);
      assert.equal(err.code, 'UNSUPPORTED_FORMAT');
      return true;
    }
  );
});

test('initUploadSession rejects empty files with HTTP 400', () => {
  assert.throws(
    () =>
      initUploadSession({
        filename: 'empty.mp4',
        fileSize: 0,
      }),
    (err: unknown) => {
      assert.ok(err instanceof UploadError);
      assert.equal(err.httpStatus, 400);
      assert.equal(err.code, 'EMPTY_FILE');
      return true;
    }
  );
});

test('completeUploadSession rejects missing chunks with HTTP 422', async () => {
  const session = initUploadSession({
    filename: 'incomplete_test.mp4',
    fileSize: 700 * 1024,
    chunkSize: 300 * 1024,
  });
  try {
    assert.equal(session.totalChunks, 3);
    saveUploadChunk({
      uploadId: session.id,
      chunkIndex: 0,
      data: Buffer.alloc(300 * 1024, 1),
    });

    await assert.rejects(
      () => completeUploadSession(session.id),
      (err: unknown) => {
        assert.ok(err instanceof UploadError);
        assert.equal(err.httpStatus, 422);
        assert.equal(err.code, 'MISSING_CHUNKS');
        return true;
      }
    );
  } finally {
    cancelUploadSession(session.id);
  }
});

test('multi-chunk upload assembles, verifies real MP4, creates project, and cleans up chunk temp dir', async () => {
  if (!fs.existsSync(SAMPLE_VIDEO)) {
    return; // skip only if sample video has not yet been generated
  }
  const bytes = fs.readFileSync(SAMPLE_VIDEO);
  const chunkSize = Math.max(256 * 1024, Math.ceil(bytes.length / 2));
  const session = initUploadSession({
    filename: 'chunked_unit_test.mp4',
    fileSize: bytes.length,
    chunkSize,
  });

  let createdProjectId: string | null = null;
  try {
    for (let i = 0; i < session.totalChunks; i++) {
      const slice = bytes.subarray(i * chunkSize, Math.min(bytes.length, (i + 1) * chunkSize));
      const res = saveUploadChunk({
        uploadId: session.id,
        chunkIndex: i,
        data: Buffer.from(slice),
      });
      assert.ok(res.session.uploadedChunks.includes(i));
    }

    const result = await completeUploadSession(session.id);
    createdProjectId = result.project.id;
    assert.equal(result.session.status, 'completed');
    assert.ok(result.project.width > 0);
    assert.ok(result.project.durationSec > 0);
    assert.equal(fs.existsSync(session.tempDir), false);
    assert.equal(fs.existsSync(result.project.sourcePath), true);
    assert.equal(DEFAULT_CHUNK_SIZE, 8 * 1024 * 1024);
  } finally {
    if (createdProjectId) {
      deleteProject(createdProjectId);
    }
    const still = getUploadSession(session.id);
    if (still && fs.existsSync(still.tempDir)) {
      fs.rmSync(still.tempDir, { recursive: true, force: true });
    }
  }
});

test('cancelUploadSession removes temp chunk folder and deletes session', () => {
  const session = initUploadSession({
    filename: 'cancel_test.mp4',
    fileSize: 512 * 1024,
    chunkSize: 256 * 1024,
  });
  saveUploadChunk({
    uploadId: session.id,
    chunkIndex: 0,
    data: Buffer.alloc(256 * 1024, 7),
  });
  assert.equal(fs.existsSync(session.tempDir), true);
  const ok = cancelUploadSession(session.id);
  assert.equal(ok, true);
  assert.equal(fs.existsSync(session.tempDir), false);
  assert.equal(getUploadSession(session.id), null);
});
