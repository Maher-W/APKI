import { Router, type IRouter } from "express";
import healthRouter from "./health";
import { phoneMcpRouter } from "./mcp";
import buildsRouter from "./builds";

const router: IRouter = Router();

router.use(healthRouter);
router.use(phoneMcpRouter);
router.use(buildsRouter);

export default router;
