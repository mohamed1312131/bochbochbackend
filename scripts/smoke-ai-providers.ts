import 'dotenv/config'
// Smoke test — exercises mock providers end-to-end to verify the abstraction.
// Run with: npx tsx scripts/smoke-ai-providers.ts
// Expected: 3 green checkmarks, exit code 0.
// If any provider throws or returns wrong shape, exit code 1.

import {
  createAiProviders,
  loadAiProviderConfigFromEnv,
} from '../src/modules/ai/providers/factory'

async function run() {
  console.log('Loading provider config from env...')
  const config = loadAiProviderConfigFromEnv()
  console.log('Config:', JSON.stringify({
    text: config.text.kind,
    image: config.image.kind,
    scene: config.scene.kind,
  }))

  console.log('\nInstantiating providers...')
  const providers = createAiProviders(config)
  console.log('  text  provider:', providers.text.constructor.name)
  console.log('  image provider:', providers.image.constructor.name)
  console.log('  scene provider:', providers.scene.constructor.name)

  // ─── Text ────────────────────────────────────────────────────────────────
  console.log('\n[1/3] Testing text provider...')
  const textResult = await providers.text.generate({
    prompt: 'Hello world',
    imageUrls: ['https://example.com/photo.jpg'],
  })
  assert(typeof textResult.text === 'string', 'text.text is a string')
  assert(textResult.text.length > 0, 'text.text is non-empty')
  assert(textResult.metadata.providerName === 'mock', 'text.providerName = mock')
  assert(typeof textResult.metadata.latencyMs === 'number', 'text.latencyMs is number')
  assert(textResult.metadata.costMillicents === 0, 'text.costMillicents = 0')
  console.log('      OK:', textResult.text.slice(0, 60), '...')

  // ─── Image ───────────────────────────────────────────────────────────────
  console.log('[2/3] Testing image provider...')
  const imageResult = await providers.image.process({
    operation: 'remove_background',
    sourceImageUrl: 'https://example.com/product.jpg',
  })
  assert(typeof imageResult.processedImageUrl === 'string', 'image.processedImageUrl is string')
  assert(imageResult.processedImageUrl.includes('mock_op='), 'image URL tagged as mock')
  assert(imageResult.metadata.providerName === 'mock', 'image.providerName = mock')
  assert(imageResult.metadata.tokensUsed === null, 'image.tokensUsed is null')
  console.log('      OK:', imageResult.processedImageUrl)

  // ─── Scene ───────────────────────────────────────────────────────────────
  console.log('[3/3] Testing scene provider...')
  const sceneResult = await providers.scene.generate({
    scenePrompt: 'minimalist white studio',
    widthPx: 1080,
    heightPx: 1080,
  })
  assert(typeof sceneResult.sceneImageUrl === 'string', 'scene.sceneImageUrl is string')
  assert(sceneResult.sceneImageUrl.includes('1080x1080'), 'scene URL has dimensions')
  assert(sceneResult.metadata.providerName === 'mock', 'scene.providerName = mock')
  console.log('      OK:', sceneResult.sceneImageUrl)

  console.log('\nAll 3 provider smoke checks passed.')
}

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`  FAIL: ${message}`)
    process.exit(1)
  }
}

run().catch((err) => {
  console.error('\nSmoke test failed:', err)
  process.exit(1)
})