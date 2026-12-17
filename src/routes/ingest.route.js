import startIngest from "../controller/ingest.controller.js";
import { Router } from "express";

const router = Router();

router.route("/ingest").post(startIngest);

export default router;
