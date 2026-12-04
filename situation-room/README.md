# Situation room (design C), on live data

Comparison build of design C for the AI Credit Stress Index. It renders the same snapshot that beta.aistress.si shows (the latest session, the weekly stress map and the daily series), so the two front ends always show the same numbers.

On Vercel the page is served at `/situation-room/` and its data at `/api/situation-room` (`api/situation-room.js`). This branch: https://ai-credit-stress-index-git-sitroom-live-gagacki-8170s-projects.vercel.app/situation-room/

Run it on any other host with Node 20 or later; there are no dependencies:

    node situation-room/server.js    # then open http://localhost:7860

- `snapshot.js` fetches beta.aistress.si and takes the `latest` and `heatmap` objects from the page's embedded data plus `/api/series`, cached for 60 seconds. Set `SRC` to read another build of the site.
- `index.html` is the design C template. `app.js` is a small runtime for it and turns the snapshot into every number and sentence on the page.

Reading the page's embedded data breaks if those objects are renamed. A JSON endpoint for the latest session and the stress map would remove that dependency.

Not investment advice.
