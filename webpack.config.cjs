const path = require('node:path');
const webpack = require('webpack');
module.exports = {
  plugins: [new webpack.NormalModuleReplacementPlugin(/(provider-env|context)\.js$/, resource => {
    // Pi's Bun environment fallback references node:fs. The frontend accepts only
    // explicit scoped values; it must never inspect OS environment or files.
    if (resource.context.includes('@earendil-works/pi-ai') && (resource.request.endsWith('provider-env.js') || resource.context.endsWith('/auth') || resource.request.endsWith('/auth/context.js'))) {
      resource.request = path.resolve(__dirname, resource.request.endsWith('provider-env.js') ? 'src/providers/browser-env.cjs' : 'src/providers/browser-auth.cjs');
    }
  })]
};
