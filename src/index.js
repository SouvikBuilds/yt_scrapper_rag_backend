import app from "./app.js";
import express from "express";

import config from "./config/envConfig.js";

const PORT = config.PORT || 4000;

app.listen(PORT, () => {
  console.log(`Server is running on port http://localhost:${PORT}`);
});


