import { findDiscussion, issueOpeningComment, loadComments, renderComments } from './blog-comment-reader.js';

const section = document.querySelector('.github-comments[data-service]');
const { service, repo, url, title } = section.dataset;
const fixedIssue = Number(section.dataset.issue) || null;
const pagePath = new URL(url).pathname;
const sessionKey = 'blog-comments:session:' + service;
const draftKey = 'blog-comments:draft:' + pagePath;
const readStatus = section.querySelector('.blog-comments-status');
const list = section.querySelector('.blog-comment-list');
const form = section.querySelector('form');
const draft = form.querySelector('textarea');
const login = form.querySelector('.blog-comment-login');
const logout = form.querySelector('.blog-comment-logout');
const submit = form.querySelector('[type="submit"]');
const account = form.querySelector('.blog-comment-account');
const feedback = form.querySelector('.blog-comment-feedback');

let auth = retrieve(sessionKey);
let popup;
let issueNumber = fixedIssue;
let comments = [];
let posting = false;
let locked = false;
const savedDraft = retrieve(draftKey);
draft.value = savedDraft?.text || '';
let requestId = savedDraft?.requestId || crypto.randomUUID();

function retrieve(key) {
  try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; }
}

function store(key, value) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch { /* The current page still works when storage is unavailable. */ }
}

function refreshControls() {
  if (auth && auth.expiresAt <= Date.now()) {
    auth = null;
    store(sessionKey, null);
  }
  login.hidden = Boolean(auth) || locked;
  logout.hidden = !auth;
  logout.disabled = posting;
  submit.hidden = !auth || locked;
  submit.disabled = posting || !draft.value.trim();
  draft.readOnly = locked || posting;
  account.textContent = auth ? '已登录为 ' + auth.user.login : '';
}

async function readDiscussion() {
  try {
    const issue = await findDiscussion({ repository: repo, pageUrl: url, issueNumber });
    if (issue) {
      issueNumber = issue.number;
      locked = Boolean(issue.locked);
      const opening = issueOpeningComment(issue);
      const replies = await loadComments({ repository: repo, issueNumber });
      comments = opening ? [opening, ...replies] : replies;
    }
    const count = renderComments(list, comments);
    readStatus.textContent = count ? '' : '还没有评论。';
    if (locked) feedback.textContent = '这篇文章的讨论已锁定。';
  } catch {
    readStatus.textContent = '评论暂时无法加载，请稍后刷新。';
  }
  refreshControls();
}

draft.addEventListener('input', () => {
  requestId = crypto.randomUUID();
  store(draftKey, { text: draft.value, requestId });
  refreshControls();
});

login.addEventListener('click', () => {
  if (popup && !popup.closed) { popup.focus(); return; }
  popup = window.open(service + '/auth/start', '_blank', 'popup,width=620,height=720');
  feedback.textContent = popup ? '请在登录窗口中完成 GitHub 授权。' : '请允许此站点打开登录窗口后再试。';
});

window.addEventListener('message', event => {
  if (!popup || event.source !== popup || event.origin !== service || event.data?.type !== 'github-comments-auth') return;
  popup = null;
  const { session, csrf, user, expiresAt } = event.data;
  if (!session || !csrf || !user?.login || !(expiresAt > Date.now())) {
    feedback.textContent = 'GitHub 登录未完成，可以重新登录。';
    return;
  }
  auth = { session, csrf, user, expiresAt };
  store(sessionKey, auth);
  feedback.textContent = '';
  refreshControls();
  draft.focus();
});

logout.addEventListener('click', () => {
  auth = null;
  store(sessionKey, null);
  feedback.textContent = '已退出评论区。';
  refreshControls();
});

const messages = {
  github_access_denied: 'GitHub 未允许发表这条评论，请检查应用授权和讨论权限。',
  discussion_changed: '讨论已更新，请刷新后重试。',
  github_rate_limited: 'GitHub 请求过于频繁，请稍后再试。',
  invalid_comment: '请输入 1 至 10000 个字符。',
  github_rejected_comment: 'GitHub 未接受这条评论，请检查讨论状态或稍后再试。'
};

async function postComment() {
  refreshControls();
  if (!auth || posting || locked || !draft.value.trim()) return;
  posting = true;
  refreshControls();
  feedback.textContent = '正在发表…';
  try {
    const response = await fetch(service + '/api/comments', {
      method: 'POST', credentials: 'omit', redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + auth.session,
        'X-CSRF-Token': auth.csrf
      },
      body: JSON.stringify({ pagePath, issueNumber, title, body: draft.value.trim(), requestId })
    });
    if (response.status === 401) {
      auth = null;
      store(sessionKey, null);
      feedback.textContent = '登录已过期，请重新登录后发表。';
      return;
    }
    const result = await response.json();
    if (!response.ok) {
      feedback.textContent = messages[result.error] || '发表失败，草稿已保留，请稍后重试。';
      return;
    }
    issueNumber = result.issueNumber;
    if (!comments.some(c => c.html_url === result.comment.html_url)) comments.push(result.comment);
    renderComments(list, comments);
    readStatus.textContent = '';
    draft.value = '';
    store(draftKey, null);
    requestId = crypto.randomUUID();
    feedback.textContent = '评论已发表。';
  } catch {
    feedback.textContent = '未收到发表结果，草稿已保留，可重试。';
  } finally {
    posting = false;
    refreshControls();
  }
}

refreshControls();
const ready = readDiscussion();
form.addEventListener('submit', async event => {
  event.preventDefault();
  await ready;
  await postComment();
});
