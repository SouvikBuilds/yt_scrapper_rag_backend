import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";

import config from "./config/envConfig.js";

const app = express();
app.use(
  cors({
    origin: config.ORIGIN,
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    optionsSuccessStatus: 204,
  }),
);

app.use(
  express.urlencoded({
    extended: true,
    limit: "16kb",
  }),
);

app.set("trust proxy", 1);
app.use(cookieParser());
app.use(express.json({ limit: "16kb" }));

app.get("/", (req, res) => {
  res.json({ message: "OK" });
});

import ingestRouter from "./routes/ingest.route.js";
import searchRouter from "./routes/search.route.js";
app.use("/api/v1", ingestRouter);
app.use("/api/v1", searchRouter);

// Error handler must be registered after all routes
import errorHandler from "./middleware/errorHandler.js";
app.use(errorHandler);

export default app;
