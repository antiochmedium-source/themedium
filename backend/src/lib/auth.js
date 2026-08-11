function isHost(req) {
  const provided = req.header('x-host-passcode');
  return !!provided && provided === process.env.HOST_PASSCODE;
}

function requireHost(req, res, next) {
  if (!isHost(req)) return res.status(401).json({ error: 'Bad or missing host passcode' });
  next();
}

function requireBookerToken(req, res, next) {
  const token = req.header('x-booker-token');
  if (!token) return res.status(400).json({ error: 'Missing x-booker-token header' });
  req.bookerToken = token;
  next();
}

function requireCronSecret(req, res, next) {
  const provided = req.header('x-cron-secret');
  if (!provided || provided !== process.env.CRON_SECRET) {
    return res.status(401).json({ error: 'Bad or missing cron secret' });
  }
  next();
}

module.exports = { isHost, requireHost, requireBookerToken, requireCronSecret };
