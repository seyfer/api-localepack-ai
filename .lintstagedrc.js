module.exports = {
  "*": () => "tsc --noEmit",
  "*.ts": filenames => {
    // Exclude config files from linting
    const filtered = filenames.filter(
      filename =>
        !filename.includes(".lintstagedrc.js") &&
        !filename.includes("commitlint.config.js"),
    );
    return filtered.length > 0 ? [`eslint --fix ${filtered.join(" ")}`] : [];
  },
  "*.{json,md,ts}": filenames => {
    return filenames.length > 0 ? [`prettier --write ${filenames.join(" ")}`] : [];
  },
};
