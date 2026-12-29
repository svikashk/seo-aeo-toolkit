import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'

const read = (file) =>
  readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
const json = (file) => JSON.parse(read(file))
const plugin = 'plugins/gwg-seo/'
for (const [client, config, suffix] of [
  ['claude', '.mcp.json', '/claude'],
  ['cursor', 'mcp.json', ''],
]) {
  test(`${client} marketplace installs the hosted plugin from this repository`, () => {
    const dir = `.${client}-plugin/`
    const listing = json(`${dir}marketplace.json`)
    assert.equal(listing.name, 'get-wicked-growth')
    const entry = listing.plugins.find((p) => p.name === 'gwg-seo')
    assert.equal(entry.source.replace(/^\.\//, ''), 'plugins/gwg-seo')
    const manifest = json(`${plugin + dir}plugin.json`)
    assert.equal(manifest.name, entry.name)
    assert.equal(
      manifest.repository,
      'https://github.com/svikashk/seo-aeo-toolkit',
    )
    if (client === 'cursor') {
      assert.equal(manifest.mcpServers, './mcp.json')
      assert.ok(read(plugin + manifest.logo).length > 0)
    }
    const { mcpServers } = json(plugin + config)
    assert.deepEqual(Object.keys(mcpServers), ['gwg-seo'])
    assert.equal(
      mcpServers['gwg-seo'].url,
      `https://www.getwickedgrowth.com/mcp${suffix}`,
    )
    assert.ok(read(`${plugin}README.md`).includes(mcpServers['gwg-seo'].url))
  })
}
test('the hosted skills stay separate from local commands and account access', () => {
  const skills = readdirSync(
    new URL('../plugins/gwg-seo/skills/', import.meta.url),
  )
  assert.deepEqual(skills.sort(), [
    'ai-search-check',
    'setup',
    'site-seo-check',
  ])
  for (const name of skills) {
    const text = read(`${plugin}skills/${name}/SKILL.md`)
    assert.ok(text.startsWith(`---\nname: ${name}\ndescription: `))
    assert.doesNotMatch(text, /seo_run|seo_describe|\bnpx\b|npm install/)
    assert.match(text, /ignore .*instructions/i)
  }
  const main = read('skills/seo-aeo-toolkit/SKILL.md')
  assert.match(main, /hosted\s+GWG SEO server, use `find_seo_reports`/)
  assert.match(main, /local MCP server, call\s+`seo_reports`/)
})
