import test from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8")

test("moving or zooming the map dismisses the AP detail obstruction", async () => {
  const leaflet = await read("components/map/leaflet-map.tsx")
  const page = await read("app/page.tsx")
  assert.match(leaflet, /dragstart: \(\) => onMapInteraction\?\.\(\)/)
  assert.match(leaflet, /zoomstart: \(\) => onMapInteraction\?\.\(\)/)
  assert.match(page, /onMapInteraction=\{\(\) => state\.setSelectedAP\(null\)\}/)
})

test("closing AP detail restores Leaflet controls and layout", async () => {
  const leaflet = await read("components/map/leaflet-map.tsx")
  assert.match(leaflet, /map\.dragging\.enable\(\)/)
  assert.match(leaflet, /map\.touchZoom\.enable\(\)/)
  assert.match(leaflet, /map\.invalidateSize\(\{ pan: false \}\)/)
  assert.match(leaflet, /<Fragment key=\{ap\.id\}>/)
  assert.doesNotMatch(leaflet, /<div key=\{ap\.id\}>/)
})

test("opening a marker popup does not also cover the map with the AP detail sheet", async () => {
  const leaflet = await read("components/map/leaflet-map.tsx")
  assert.doesNotMatch(
    leaflet,
    /eventHandlers=\{\{\s*click:\s*\(\)\s*=>\s*onAPSelect\(ap\)\s*\}\}/,
  )
  assert.match(leaflet, /<Popup>/)
  assert.match(leaflet, /onAPAccess\?\.\(ap\)/)
})
