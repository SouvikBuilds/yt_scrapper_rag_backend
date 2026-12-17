import { searchDigest } from "../controller/search.controller.js";
import { Router } from "express";

const router = Router();

router.route("/search").post(searchDigest);

export default router;
