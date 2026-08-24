import { createApp } from "./src/app.js";
import config, { validateConfig } from "./src/config.js";

validateConfig();

const app = createApp();

app.listen(config.port, () => {
  console.log(`GitHub access report service listening on port ${config.port}`);
});
