// Pin the build variant to the generated ios/ project. Xcode runs app.config.js again while building, and
// an APP_VARIANT that was only set for `expo prebuild` is gone by then, so a prod project would silently
// ship as dev (test ads, free "Remove ads"). Xcode's script phases read ios/.xcode.env, so export it there.
const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

const MARKER = '# shoppendo-variant';

function pinVariant(env, variant) {
  const kept = env.split('\n').filter(line => !line.includes(MARKER)).join('\n').trimEnd();
  return `${kept}${kept ? '\n' : ''}export APP_VARIANT=${variant} ${MARKER}\n`;
}

module.exports = config => withDangerousMod(config, ['ios', cfg => {
  const file = path.join(cfg.modRequest.platformProjectRoot, '.xcode.env');
  const env = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : 'export NODE_BINARY=$(command -v node)\n';
  fs.writeFileSync(file, pinVariant(env, cfg.extra.variant));
  return cfg;
}]);
module.exports.pinVariant = pinVariant;
