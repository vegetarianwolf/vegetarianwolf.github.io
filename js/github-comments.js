(() => {
  const section = document.querySelector('.github-comments');
  if (!section) return;

  const { repo, issue, postTitle, postUrl } = section.dataset;
  const api = `https://api.github.com/repos/${repo}`;
  const issuesUrl = `https://github.com/${repo}/issues`;
  const link = section.querySelector('.github-comments-link');
  const status = section.querySelector('.github-comments-status');
  const list = section.querySelector('.github-comment-list');
  const discussionMarker = '<!-- blog-comment -->';
  const dateFormat = new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'long',
    timeZone: 'Asia/Shanghai'
  });

  async function* pages(path, params = {}) {
    let page = 1;
    let hasNextPage;
    do {
      const query = new URLSearchParams({ ...params, per_page: 100, page });
      const response = await fetch(`${api}${path}?${query}`, { credentials: 'omit' });
      if (!response.ok) throw new Error(`GitHub API returned ${response.status}`);
      hasNextPage = /rel="next"/.test(response.headers.get('Link') || '');
      yield await response.json();
      page += 1;
    } while (hasNextPage);
  }

  async function findDiscussion() {
    const article = new URL(postUrl);
    for await (const issues of pages('/issues', { state: 'all', sort: 'created', direction: 'asc' })) {
      for (const candidate of issues) {
        if (candidate.pull_request) continue;
        const firstLine = candidate.body?.split('\n', 1)[0].trim();
        if (!firstLine?.startsWith(article.origin + '/')) continue;
        const candidateUrl = new URL(firstLine);
        if (candidateUrl.pathname === article.pathname) return candidate;
      }
    }
    return null;
  }

  function appendComment(comment, body, url) {
    const entry = document.createElement('article');
    const header = document.createElement('div');
    const author = document.createElement('strong');
    const timestamp = document.createElement('a');
    const text = document.createElement('p');
    entry.className = 'github-comment';
    header.className = 'github-comment-meta';
    author.textContent = comment.user?.login || 'GitHub 用户';
    timestamp.className = 'github-comment-date';
    timestamp.href = url;
    timestamp.textContent = dateFormat.format(new Date(comment.created_at));
    text.className = 'github-comment-body';
    text.textContent = body;
    header.append(author, timestamp);
    entry.append(header, text);
    list.append(entry);
  }

  async function loadDiscussion() {
    status.textContent = '正在加载评论…';
    try {
      const discussion = issue ? null : await findDiscussion();
      const issueNumber = issue || discussion?.number;
      if (!issueNumber) {
        const query = new URLSearchParams({
          title: postTitle,
          body: `${postUrl}\n${discussionMarker}\n\n`
        });
        link.href = `${issuesUrl}/new?${query}`;
        link.textContent = '在 GitHub 开启讨论';
        status.textContent = '还没有评论。';
        return;
      }

      const issueUrl = `${issuesUrl}/${issueNumber}`;
      link.href = issueUrl;
      link.textContent = '在 GitHub 回复';
      const firstComment = discussion?.body?.split('\n').slice(1);
      if (firstComment?.shift()?.trim() === discussionMarker) {
        const body = firstComment.join('\n').trim();
        if (body) appendComment(discussion, body, issueUrl);
      }
      for await (const comments of pages(`/issues/${issueNumber}/comments`)) {
        for (const comment of comments) {
          appendComment(comment, comment.body, `${issueUrl}#issuecomment-${comment.id}`);
        }
      }
      status.textContent = list.childElementCount ? '' : '还没有评论。';
    } catch {
      status.textContent = '评论暂时无法完整加载，可以在 GitHub 查看。';
    }
  }

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      void loadDiscussion();
    }, { rootMargin: '200px' });
    observer.observe(section);
  } else {
    void loadDiscussion();
  }
})();
