import { Router, type IRouter } from "express";
import healthRouter from "./health";
import analysisRouter from "./analysis";
import watchlistRouter from "./watchlist";
import scanRouter from "./scan";
import copilotRouter from "./copilot";
import brainRouter from "./brain";
import calibrationRouter from "./calibration";
import crewRouter from "./crew";
import researchRouter from "./research";
import memoryRouter from "./memory";
import kronosRouter from "./kronos";
import accuracyRouter from "./accuracy";
import backtestRouter from "./backtest";

const router: IRouter = Router();

router.use(healthRouter);
router.use(analysisRouter);
router.use(watchlistRouter);
router.use(scanRouter);
// Static research endpoints must be registered before /research/:symbol or
// Express will interpret words such as "accuracy" as ticker symbols.
router.use(accuracyRouter);
router.use(researchRouter);
router.use(memoryRouter);
router.use(kronosRouter);
router.use(backtestRouter);
router.use("/copilot", copilotRouter);
router.use("/brain", brainRouter);
router.use(calibrationRouter);
router.use("/crew", crewRouter);

export default router;
