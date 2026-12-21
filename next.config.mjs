import { withWorkflow } from 'workflow/next';

export default withWorkflow({
  serverExternalPackages: ['@explorer/qr', 'sharp', 'jsqr', 'pg'],
  outputFileTracingIncludes: {
    '/*': ['./packages/qr/**/*', './node_modules/@explorer/qr/**/*', './starter/*.csv'],
  },
});
