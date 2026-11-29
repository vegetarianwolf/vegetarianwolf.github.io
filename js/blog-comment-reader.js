const apiOrigin = 'https://api.github.com';
const issueMediaType = 'application/vnd.github.full+json';
const commentMarker = '<!-- blog-comment -->';
const commentDate = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

const markdownTags = new Set([
  'a', 'b', 'blockquote', 'br', 'code', 'dd', 'del', 'details', 'div', 'dl',
  'dt', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'li',
  'ol', 'p', 'pre', 's', 'span', 'strong', 'summary', 'table', 'tbody',
  'td', 'th', 'thead', 'tr', 'ul',
]);
const skippedTags = new Set(['embed', 'iframe', 'object', 'script', 'style', 'svg', 'template']);
const githubImageHosts = new Set([
  'camo.githubusercontent.com',
  'github.com',
  'private-user-images.githubusercontent.com',
  'user-images.githubusercontent.com',
]);

function issuesUrl(repository) {
  const [owner, name] = repository.split('/');
  return new URL(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues`, apiOrigin);
}

async function githubGet(url, accept = 'application/vnd.github+json') {
  const response = await fetch(url, {
    cache: 'no-cache',
    credentials: 'omit',
    headers: { Accept: accept },
  });
  if (!response.ok) throw new Error(`GitHub API returned HTTP ${response.status}`);
  return response;
}

async function* pages(url, accept) {
  while (url) {
    const response = await githubGet(url, accept);
    yield await response.json();
    const link = response.headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/i);
    if (!link) return;
    url = new URL(link[1]);
    if (url.origin !== apiOrigin) {
      throw new Error('GitHub API returned an unexpected pagination URL');
    }
  }
}

function secureUrl(value, base) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value, base);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function canonicalPath(path) {
  try {
    return decodeURI(path).replace(/^\/|\/(?:index\.html)?$/g, '');
  } catch {
    return null;
  }
}

function canonicalUrl(url) {
  if (!url) return null;
  const path = canonicalPath(url.pathname);
  return path === null ? null : `${url.origin}/${path}`;
}

function isArticleIssue(issue, articleUrl, articlePath) {
  if (issue.pull_request) return false;
  const lines = (issue.body || '').trim().split(/\r?\n/);
  const firstLine = lines[0].trim();
  const originalSite = canonicalUrl(secureUrl(firstLine.replace(/^<|>$/g, '')));
  if (originalSite !== null) return originalSite === articleUrl;

  // Utterances issues end with a Markdown link to the canonical article.
  const articleLink = firstLine.startsWith('# ')
    ? lines.at(-1).match(/^\[(https:\/\/[^\]\r\n]+)\]\(\1\)$/)
    : null;
  if (articleLink) return canonicalUrl(secureUrl(articleLink[1])) === articleUrl;

  const titlePath = canonicalPath(issue.title?.trim() || '');
  return Boolean(titlePath && titlePath === articlePath);
}

export async function findDiscussion({ repository, pageUrl, issueNumber }) {
  const url = issuesUrl(repository);
  if (issueNumber) {
    const response = await githubGet(`${url}/${encodeURIComponent(issueNumber)}`, issueMediaType);
    return response.json();
  }

  const permalink = secureUrl(pageUrl);
  const articleUrl = canonicalUrl(permalink);
  if (!articleUrl) return null;
  const articlePath = canonicalPath(permalink.pathname);
  url.search = new URLSearchParams({
    direction: 'asc',
    per_page: '100',
    sort: 'created',
    state: 'all',
  });
  for await (const batch of pages(url, issueMediaType)) {
    const match = batch.find((issue) => isArticleIssue(issue, articleUrl, articlePath));
    if (match) return match;
  }
  return null;
}

export async function loadComments({ repository, issueNumber }) {
  const url = new URL(`${issuesUrl(repository)}/${encodeURIComponent(issueNumber)}/comments`);
  url.searchParams.set('per_page', '100');
  const comments = [];
  for await (const batch of pages(url, issueMediaType)) {
    comments.push(...batch);
  }
  return comments;
}

export function issueOpeningComment(issue) {
  if (!issue?.body) return null;
  const [permalink, marker, blank, ...lines] = issue.body.split(/\r?\n/);
  if (!secureUrl(permalink) || marker?.trim() !== commentMarker || blank !== '') return null;
  const body = lines.join('\n').trim();
  if (!body) return null;

  let bodyHtml;
  if (issue.body_html) {
    const template = document.createElement('template');
    template.innerHTML = issue.body_html;
    const first = template.content.firstElementChild;
    if (first?.localName === 'p' && first.textContent.trim() === permalink.trim()) {
      first.remove();
      bodyHtml = template.innerHTML.trim();
    }
  }
  return { ...issue, body, body_html: bodyHtml, body_text: body };
}

function appendMarkdown(parent, node, commentUrl) {
  if (node.nodeType === Node.TEXT_NODE) {
    parent.append(document.createTextNode(node.textContent));
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE || skippedTags.has(node.localName)) return;
  const { localName: tag } = node;
  const safe = markdownTags.has(tag) ? document.createElement(tag) : parent;
  if (tag === 'a') {
    const url = secureUrl(node.getAttribute('href'), commentUrl);
    if (url) {
      safe.href = url.href;
      safe.rel = 'nofollow ugc noreferrer';
    }
  }
  if (tag === 'img') {
    const url = secureUrl(node.getAttribute('src'), commentUrl);
    if (!url || !githubImageHosts.has(url.hostname)) {
      parent.append(document.createTextNode(node.getAttribute('alt') || ''));
      return;
    }
    safe.src = url.href;
    safe.alt = node.getAttribute('alt') || '';
    safe.loading = 'lazy';
    safe.referrerPolicy = 'no-referrer';
  }
  for (const child of node.childNodes) appendMarkdown(safe, child, commentUrl);
  if (safe !== parent) parent.append(safe);
}

export function renderComments(container, comments) {
  const fragment = document.createDocumentFragment();
  const visible = comments.filter((comment) => !comment.minimized);
  for (const comment of visible) {
    const article = document.createElement('article');
    article.className = 'blog-comment';
    const meta = document.createElement('div');
    meta.className = 'blog-comment-meta';
    const author = document.createElement('strong');
    author.textContent = comment.user?.login || 'GitHub 用户';
    meta.append(author);

    const date = new Date(comment.created_at || '');
    const url = secureUrl(comment.html_url);
    if (Number.isFinite(date.getTime())) {
      const time = document.createElement('time');
      time.className = 'blog-comment-date';
      time.dateTime = date.toISOString();
      const { year, month, day } = Object.fromEntries(
        commentDate.formatToParts(date).map(({ type, value }) => [type, value]),
      );
      time.textContent = `${year}年${month}月${day}日`;
      if (url?.hostname === 'github.com') {
        const link = document.createElement('a');
        link.href = url.href;
        link.append(time);
        meta.append(link);
      } else {
        meta.append(time);
      }
    }

    const content = document.createElement('div');
    content.className = 'blog-comment-body';
    if (comment.body_html) {
      const template = document.createElement('template');
      template.innerHTML = comment.body_html;
      for (const node of template.content.childNodes) appendMarkdown(content, node, url?.href || 'https://github.com');
    } else {
      content.classList.add('blog-comment-plain');
      content.textContent = comment.body ?? comment.body_text ?? '';
    }
    article.append(meta, content);
    fragment.append(article);
  }
  container.replaceChildren(fragment);
  return visible.length;
}
