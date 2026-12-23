// Xcode's Run button builds the Debug configuration by default, which loads JavaScript from Metro
// ("No script URL provided" when Metro isn't running). Switch the scheme's Run action to Release so
// Run installs a self-contained app with the bundle embedded. Use `npx expo run:ios` for Metro development.
const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

module.exports = function withIosReleaseRun(config) {
  return withDangerousMod(config, ['ios', cfg => {
    const root = cfg.modRequest.platformProjectRoot;
    for (const project of fs.readdirSync(root).filter(name => name.endsWith('.xcodeproj'))) {
      const dir = path.join(root, project, 'xcshareddata', 'xcschemes');
      if (!fs.existsSync(dir)) continue;
      for (const file of fs.readdirSync(dir).filter(name => name.endsWith('.xcscheme'))) {
        const scheme = path.join(dir, file);
        const xml = fs.readFileSync(scheme, 'utf8');
        const next = xml.replace(/(<LaunchAction\s+buildConfiguration\s*=\s*)"Debug"/, '$1"Release"');
        if (next !== xml) fs.writeFileSync(scheme, next);
      }
    }
    return cfg;
  }]);
};
