'use strict';
// No OS credential discovery: configured API keys are passed explicitly.
exports.defaultProviderAuthContext = () => ({env: async () => undefined, fileExists: async () => false});
