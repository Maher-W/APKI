// Signs release APKs with your own key when Gradle gets these properties
// (for example ORG_GRADLE_PROJECT_apkBuilderStoreFile=...):
//   apkBuilderStoreFile, apkBuilderStorePassword, apkBuilderKeyAlias, apkBuilderKeyPassword
// Without them the Expo default (the public debug key) is used. Keep the same key
// for every release, or Android refuses to install updates over the old app.
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// with-release-signing';

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (gradleConfig) => {
    if (gradleConfig.modResults.contents.includes(MARKER)) return gradleConfig;
    gradleConfig.modResults.contents += `
${MARKER}
if (project.hasProperty("apkBuilderStoreFile")) {
    android {
        signingConfigs {
            apkBuilderRelease {
                storeFile file(project.property("apkBuilderStoreFile"))
                storePassword project.property("apkBuilderStorePassword")
                keyAlias project.property("apkBuilderKeyAlias")
                keyPassword project.property("apkBuilderKeyPassword")
            }
        }
        buildTypes {
            release {
                signingConfig signingConfigs.apkBuilderRelease
            }
        }
    }
}
`;
    return gradleConfig;
  });
};
