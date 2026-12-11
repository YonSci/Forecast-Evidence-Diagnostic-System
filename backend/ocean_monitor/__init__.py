"""Observed ENSO / IOD index monitor (NOAA CPC + ERSSTv5 + OISST v2.1).

Not imported by the API (app/): it needs xarray/netCDF4, which the deployed
service does not install. Run by scripts/update_ocean_indices.py, normally from
the scheduled GitHub Actions workflow .github/workflows/update-ocean-indices.yml.
"""
