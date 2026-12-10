const withGoogleServicesEnv = (config) => {
  const envPath = process.env.GOOGLE_SERVICES_JSON;
  if (envPath) {
    config.android = {
      ...config.android,
      googleServicesFile: envPath,
    };
  }
  return config;
};

module.exports = withGoogleServicesEnv;
