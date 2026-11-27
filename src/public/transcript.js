export function createTranscriptView(transcriptLog) {
  const activeTranscriptBubbles = { user: null, assistant: null };
  const browserResultBubbles = new Map();
  const recentAssistantTexts = [];
  let lastTrackedAssistantBubble = null;

  function createBubble(role) {
    const bubble = document.createElement('div');
    bubble.className = `msg msg-${role}`;
    const roleEl = document.createElement('div');
    roleEl.className = 'msg-role';
    roleEl.textContent = role;
    const bodyEl = document.createElement('div');
    bodyEl.className = 'msg-body';
    bubble.append(roleEl, bodyEl);
    transcriptLog.appendChild(bubble);
    return bubble;
  }

  function finalize(role) {
    const bubble = activeTranscriptBubbles[role];
    activeTranscriptBubbles[role] = null;
    if (!bubble || !bubble.isConnected) return;
    const bodyText = bubble.querySelector('.msg-body')?.textContent?.trim() ?? '';
    if (!bodyText) {
      bubble.remove();
      return;
    }
    const prev = bubble.previousElementSibling;
    const prevText = prev?.querySelector('.msg-body')?.textContent?.trim() ?? '';
    if (prev?.classList.contains(`msg-${role}`) && prevText === bodyText) {
      bubble.remove();
    }
  }

  function append(role, text, isFinal) {
    const otherRole = role === 'user' ? 'assistant' : 'user';
    finalize(otherRole);

    let bubble = activeTranscriptBubbles[role];
    if (bubble && bubble !== transcriptLog.lastElementChild) {
      bubble = null;
      activeTranscriptBubbles[role] = null;
    }

    if (!text) {
      if (isFinal) finalize(role);
      return;
    }

    if (!bubble) {
      const prevBubble = transcriptLog.lastElementChild;
      const prevText = prevBubble?.querySelector('.msg-body')?.textContent?.trim() ?? '';
      if (isFinal && prevBubble?.classList.contains(`msg-${role}`) && prevText === text.trim()) {
        return;
      }
      bubble = createBubble(role);
      activeTranscriptBubbles[role] = bubble;
    }

    const body = bubble.querySelector('.msg-body');
    if (!(isFinal && text.trim() && body.textContent.trim() === text.trim())) {
      body.textContent += text;
    }
    if (role === 'assistant') {
      const bodyText = body.textContent.trim();
      if (bodyText) {
        if (lastTrackedAssistantBubble === bubble && recentAssistantTexts.length > 0) {
          recentAssistantTexts[recentAssistantTexts.length - 1] = bodyText;
        } else {
          lastTrackedAssistantBubble = bubble;
          recentAssistantTexts.push(bodyText);
          if (recentAssistantTexts.length > 3) {
            recentAssistantTexts.shift();
          }
        }
      }
    }
    if (isFinal) {
      finalize(role);
    }
    transcriptLog.scrollTop = transcriptLog.scrollHeight;
  }

  function renderBrowserUserResult(resultIndex, transcript, isFinal) {
    let bubble = browserResultBubbles.get(resultIndex);
    if (!bubble || !bubble.isConnected) {
      finalize('assistant');
      finalize('user');
      bubble = createBubble('user');
      browserResultBubbles.set(resultIndex, bubble);
      activeTranscriptBubbles.user = bubble;
    }

    bubble.querySelector('.msg-body').textContent = transcript;

    if (isFinal) {
      browserResultBubbles.delete(resultIndex);
      if (activeTranscriptBubbles.user === bubble) {
        finalize('user');
      } else {
        const prev = bubble.previousElementSibling;
        const bodyText = bubble.querySelector('.msg-body')?.textContent?.trim() ?? '';
        const prevText = prev?.querySelector('.msg-body')?.textContent?.trim() ?? '';
        if (!bodyText || (prev?.classList.contains('msg-user') && prevText === bodyText)) {
          bubble.remove();
        }
      }
    }

    transcriptLog.scrollTop = transcriptLog.scrollHeight;
  }

  function removeBrowserUserResult(resultIndex) {
    const existing = browserResultBubbles.get(resultIndex);
    if (!existing) return;
    if (activeTranscriptBubbles.user === existing) {
      activeTranscriptBubbles.user = null;
    }
    existing.remove();
    browserResultBubbles.delete(resultIndex);
  }

  function reset() {
    transcriptLog.innerHTML = '';
    activeTranscriptBubbles.user = null;
    activeTranscriptBubbles.assistant = null;
    browserResultBubbles.clear();
    recentAssistantTexts.length = 0;
    lastTrackedAssistantBubble = null;
  }

  return {
    reset,
    finalize,
    append,
    renderBrowserUserResult,
    removeBrowserUserResult,
    clearBrowserResults: () => browserResultBubbles.clear(),
    getRecentAssistantTexts: () => recentAssistantTexts,
  };
}
