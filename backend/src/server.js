const app = require('./app');
const { startCaptureLoop } = require('./jobs/captureLoop');

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`The Medium backend listening on :${PORT}`);
  startCaptureLoop();
});
