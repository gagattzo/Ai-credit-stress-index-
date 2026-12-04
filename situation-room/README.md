# Situation room (design C), on live data

Comparison build of design C for the AI Credit Stress Index. It renders the same snapshot that beta.aistress.si shows (the latest session, the weekly stress map and the daily series), so the two front ends always show the same numbers.

Live: https://gagattzo-aics-situation-room.hf.space

Run it locally with Node 20 or later; there are no dependencies:

    node server.js    # then open http://localhost:7860

- `server.js` fetches beta.aistress.si, takes the `latest` and `heatmap` objects from the page's embedded data plus `/api/series`, caches them for 60 seconds and serves them at `/api/snapshot`. Set `SRC` to read another build of the site.
- `public/index.html` is the design C template. `public/app.js` is a small runtime for it and turns the snapshot into every number and sentence on the page.

Reading the page's embedded data breaks if those objects are renamed. A JSON endpoint for the latest session and the stress map would remove that dependency.

Not investment advice.
