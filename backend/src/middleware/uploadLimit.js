import multer from 'multer';

// multer refuses a file over the route's limit with a MulterError that says
// only LIMIT_FILE_SIZE, not what the limit was, so the app-wide error handler
// used to print one number (10 MB) for every route, whatever the route allowed.
// A route that builds its multer through sizedUpload() has the refusal carry
// its own limit (err.limitBytes), and the message is made from that.

/** "15 MB", "512 KB": the limit as a person reads it. */
export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n >= 1024 * 1024) {
    const mb = n / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
  }
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} bytes`;
}

/** The message for a file over the limit; it names the limit only when it is known. */
export function uploadTooBigMessage(err) {
  const limit = formatBytes(err?.limitBytes);
  return limit
    ? `The file is too large: this upload takes files up to ${limit}.`
    : 'The file is too large for this upload.';
}

/**
 * multer(options), with every middleware it makes tagging a size refusal with
 * the limit it enforced.
 */
export function sizedUpload(options = {}) {
  const m = multer(options);
  const limitBytes = options.limits?.fileSize ?? null;
  const tag = (mw) => (req, res, next) => mw(req, res, (err) => {
    if (err && err.code === 'LIMIT_FILE_SIZE' && limitBytes) err.limitBytes = limitBytes;
    next(err);
  });
  return {
    single: (name) => tag(m.single(name)),
    array: (name, max) => tag(m.array(name, max)),
    fields: (fields) => tag(m.fields(fields)),
    none: () => tag(m.none()),
    any: () => tag(m.any()),
  };
}
