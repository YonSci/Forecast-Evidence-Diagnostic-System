import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles

from app.services import ncsafe  # noqa: F401 - one lock for every netCDF/HDF5 call (see ncsafe)
from app.services import memory as _memory

_memory.limit_arenas()  # before any thread starts (see app/services/memory.py)
from app.config import (
    OVERLAYS_DIR,
    SST_OVERLAYS_DIR,
    ATMOS_OVERLAYS_DIR,
    ATMOS_PUBLICATION_DIR,
    ATMOS_PUBLICATION_COMPARISON_DIR,
    GALLERY_DIR,
    FRONTEND_ORIGIN_DEFAULT,
    OCEAN_INCLUDE_PROVISIONAL,
    OCEAN_REFRESH_HOURS,
)
from app.routers import meta, anomaly, evidence, oceanic, atmospheric, methodology, gallery, drivers, rainfall, alerts, changes, decision, advisory, data_status, downloads
from app.services.ocean import updater as ocean_updater
from app.services import startup as startup_service

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Observed ENSO/IOD indices re-check NOAA in a daemon thread. Note: with
    # several uvicorn workers each would run its own scheduler -- this app is
    # deployed as a single worker (render.yaml). New rainfall is fetched in a
    # thread of its own, once the start-up build below is done.
    import threading

    prewarmed = startup_service.prewarmed
    if OCEAN_REFRESH_HOURS > 0:
        drivers.scheduler = ocean_updater.OceanIndexScheduler(
            interval_hours=OCEAN_REFRESH_HOURS,
            include_provisional=OCEAN_INCLUDE_PROVISIONAL,
            rain=ocean_updater.RainfallScheduler(ready=prewarmed),
        )
        drivers.scheduler.start()
        logger.info("Observed ocean indices: auto-update every %.1f h", OCEAN_REFRESH_HOURS)
    # The Drought Monitor's SPI takes seconds to compute on a small server:
    # do it in the background now rather than on the first visitor's request.
    from app.services import alerts as alerts_service
    from app.services import changes as changes_service
    from app.services import decision as decision_service
    from app.services.rainfall import bulletin, drought, dry_spells, onset, season_end, season_progress, track_record

    def _prewarm() -> None:
        try:
            drought.prewarm()
            season_progress.prewarm()
            onset.prewarm()
            dry_spells.prewarm()
            season_end.prewarm()
            bulletin.prewarm()
            track_record.prewarm()
            alerts_service.prewarm()
            changes_service.prewarm()
            decision_service.prewarm()
            _memory.trim()
        finally:
            prewarmed.set()

    threading.Thread(target=_prewarm, name="rain-prewarm", daemon=True).start()
    yield
    if drivers.scheduler is not None:
        drivers.scheduler.stop()
        drivers.scheduler = None


app = FastAPI(
    title="Oceanic Forecast Evidence and Diagnostic System API",
    description=(
        "Serves NMME/ERA5/CFSv2-derived rainfall, temperature, and circulation "
        "diagnostics for Ethiopia's Kiremt/JJAS 2026 rainfall outlook, across "
        "three real NMME initialization cycles (May, June, July 2026), plus "
        "live observed ENSO/IOD indices from NOAA (/api/drivers)."
    ),
    version="1.1.0",
    lifespan=lifespan,
)

# FRONTEND_ORIGIN can be a single origin or a comma-separated list (e.g. a
# Vercel preview URL plus the production domain).
_origins_env = os.environ.get("FRONTEND_ORIGIN", FRONTEND_ORIGIN_DEFAULT)
allow_origins = [o.strip() for o in _origins_env.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allow_origins,
    allow_credentials=False,
    # POST only for /api/drivers/refresh ("Check for updates").
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

# The SST-map JSON is a few hundred kB of grid values; gzip cuts it ~4x.
app.add_middleware(GZipMiddleware, minimum_size=2048)

class RevalidateStaticFiles(StaticFiles):
    """Static overlays/gallery images get regenerated in place (same filename,
    new pixels) whenever the underlying data pipeline reruns. Without an
    explicit Cache-Control, browsers apply heuristic freshness to the default
    Last-Modified/ETag response and can keep serving a stale cached image
    indefinitely instead of revalidating. `no-cache` forces a conditional GET
    on every load, so a change on disk is always picked up."""

    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        response.headers["Cache-Control"] = "no-cache"
        return response


app.mount("/static/overlays", RevalidateStaticFiles(directory=OVERLAYS_DIR), name="overlays")
app.mount("/static/sst_overlays", RevalidateStaticFiles(directory=SST_OVERLAYS_DIR), name="sst_overlays")
app.mount("/static/atmos_overlays", RevalidateStaticFiles(directory=ATMOS_OVERLAYS_DIR), name="atmos_overlays")
app.mount("/static/atmos_publication", RevalidateStaticFiles(directory=ATMOS_PUBLICATION_DIR), name="atmos_publication")
app.mount(
    "/static/atmos_publication_comparison",
    RevalidateStaticFiles(directory=ATMOS_PUBLICATION_COMPARISON_DIR),
    name="atmos_publication_comparison",
)
app.mount("/static/gallery", RevalidateStaticFiles(directory=GALLERY_DIR), name="gallery")

app.include_router(meta.router)
app.include_router(anomaly.router)
app.include_router(evidence.router)
app.include_router(oceanic.router)
app.include_router(atmospheric.router)
app.include_router(methodology.router)
app.include_router(gallery.router)
app.include_router(drivers.router)
app.include_router(data_status.router)
app.include_router(downloads.router)
app.include_router(rainfall.router)
app.include_router(alerts.router)
app.include_router(changes.router)
app.include_router(decision.router)
app.include_router(advisory.router)


@app.get("/api/health", tags=["health"])
def health() -> dict:
    # "service" is a distinguishing marker, not just a generic {"status":"ok"} --
    # useful when something else is already listening on the expected port
    # (e.g. another local API) and would otherwise look "healthy" too.
    return {
        "status": "ok",
        "service": "forecast-evidence-api",
        "ocean_indices_available": ocean_updater.has_indices(),
        "startup": startup_service.report(),
    }


@app.get("/", tags=["health"])
def root() -> dict:
    return {
        "name": "Oceanic Forecast Evidence and Diagnostic System API",
        "docs": "/docs",
        "health": "/api/health",
    }
