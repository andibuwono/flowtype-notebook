'use strict';
exports.getProviderEnvValue = (name, scoped) => scoped?.[name] || undefined;
