import { Router } from "express";
import config from "../config.js";
import {
  generateAccessReport,
  clearReportCache,
} from "../services/accessReportService.js";

const router = Router();

/**
 * GET /api/organizations/:org/access-report
 *
 * Query params:
 *   refresh=true   - bypass the cache and regenerate the report from GitHub
 *
 * Returns a JSON access report mapping users to the repositories they
 * have access to within the given GitHub organization.
 */
router.get("/organizations/:org/access-report", async (req, res, next) => {
  try {
    const { org } = req.params;
    const forceRefresh = req.query.refresh === "true";

    const report = await generateAccessReport(org, { forceRefresh });
    res.json(report);
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/access-report
 * Convenience alias that uses the default org configured via GITHUB_ORG.
 */
router.get("/access-report", async (req, res, next) => {
  try {
    const org = config.github.defaultOrg;
    if (!org) {
      return res.status(400).json({
        error:
          "No organization specified and GITHUB_ORG is not configured. Use /api/organizations/:org/access-report instead.",
      });
    }
    const forceRefresh = req.query.refresh === "true";
    const report = await generateAccessReport(org, { forceRefresh });
    res.json(report);
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /api/organizations/:org/access-report/cache
 * Manually invalidate the cached report for an organization.
 */
router.delete("/organizations/:org/access-report/cache", (req, res) => {
  clearReportCache(req.params.org);
  res.status(204).send();
});

export default router;
