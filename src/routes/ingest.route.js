import startIngest, { getIngestStatus } from "../controller/ingest.controller.js";
import { Router } from "express";

const router = Router();

router.route("/ingest").post(startIngest);
router.route("/ingest/:playlistId").get(getIngestStatus);

export default router;
