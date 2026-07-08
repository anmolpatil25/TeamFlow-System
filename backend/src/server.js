require('dotenv').config();
const app = require('./app');
const { startReviewEscalationJob } = require('./jobs/reviewEscalationJob');

const PORT = process.env.PORT || 4000;

app.listen(PORT, () => {
  console.log(`TeamFlow API listening on port ${PORT} [${process.env.NODE_ENV || 'development'}]`);
  startReviewEscalationJob();
});
