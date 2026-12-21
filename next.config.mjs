import { withWorkflow } from 'workflow/next';

export default withWorkflow({
  serverExternalPackages: ['@explorer/qr', 'sharp', 'jsqr', 'zxing-wasm'],
  outputFileTracingIncludes: {
    '/*': ['./packages/qr/**/*', './node_modules/@explorer/qr/**/*', './node_modules/zxing-wasm/dist/reader/*.wasm', './starter/*.csv'],
  },
});
