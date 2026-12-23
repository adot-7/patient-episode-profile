import { loadServerEnvironment } from './environment.js';

loadServerEnvironment();
// Load local configuration before initializing the application.
const { createApp } = await import('./app.js');

const port = Number(process.env.PORT || 3002);

createApp().listen(port, () => {
  console.log(`Patient Episode Profile listening on http://localhost:${port}`);
  console.log('AI provider: Gemini');
  console.log(`Direct Sansys API: ${process.env.SANSYS_BASE_URL || 'https://ctehr.sansysinformatics.in/api'}`);
});
