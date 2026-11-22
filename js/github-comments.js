(() => {
  const section = document.querySelector('.github-comments');
  if (!section) return;

  const { repo, issue } = section.dataset;
  const client = document.createElement('script');
  client.src = 'https://utteranc.es/client.js';
  client.crossOrigin = 'anonymous';
  client.async = true;
  client.setAttribute('repo', repo);

  // Keep the original Gitalk discussion on posts that already have one.
  if (issue) {
    client.setAttribute('issue-number', issue);
  } else {
    client.setAttribute('issue-term', 'pathname');
  }

  // Fluid also uses these values when the reader toggles the site's theme.
  window.UtterancesThemeLight = 'github-light';
  window.UtterancesThemeDark = 'github-dark';
  const scheme = document.documentElement.getAttribute('data-user-color-scheme');
  const themes = { light: window.UtterancesThemeLight, dark: window.UtterancesThemeDark };
  client.setAttribute('theme', themes[scheme] || 'preferred-color-scheme');
  client.addEventListener('error', () => {
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = '评论区加载失败，请刷新页面重试。';
    section.append(status);
  });
  section.append(client);
})();
