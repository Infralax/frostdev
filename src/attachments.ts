let mainChatFiles: File[] = [];
let splitChatFiles: File[] = [];

export function getActiveFiles(): File[] {
  // If mainChatFiles has contents, it means we originated from the main chat
  if (mainChatFiles.length > 0) {
    return [...mainChatFiles];
  }
  return [...splitChatFiles];
}

export function clearActiveFiles() {
  mainChatFiles = [];
  splitChatFiles = [];
  
  const mainPreview = document.getElementById('main-chat-attachments-preview');
  if (mainPreview) mainPreview.innerHTML = '';
  
  const splitPreview = document.getElementById('split-chat-attachments-preview');
  if (splitPreview) splitPreview.innerHTML = '';
}

function renderPreviews(files: File[], containerId: string, fileArrayRef: File[], inputId: string) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.innerHTML = '';
  
  files.forEach((file, index) => {
    const wrapper = document.createElement('div');
    wrapper.style.position = 'relative';
    wrapper.style.width = '48px';
    wrapper.style.height = '48px';
    wrapper.style.borderRadius = '8px';
    wrapper.style.overflow = 'hidden';
    wrapper.style.border = '1px solid var(--frost-border, #e2e8f0)';
    wrapper.style.backgroundColor = 'var(--frost-bg, #ffffff)';
    wrapper.style.display = 'flex';
    wrapper.style.alignItems = 'center';
    wrapper.style.justifyContent = 'center';

    if (file.type.startsWith('image/')) {
      const img = document.createElement('img');
      img.src = URL.createObjectURL(file);
      img.style.width = '100%';
      img.style.height = '100%';
      img.style.objectFit = 'cover';
      wrapper.appendChild(img);
    } else {
      const icon = document.createElement('div');
      icon.innerHTML = '📄';
      icon.style.fontSize = '24px';
      wrapper.appendChild(icon);
    }

    const removeBtn = document.createElement('button');
    removeBtn.innerHTML = '×';
    removeBtn.style.position = 'absolute';
    removeBtn.style.top = '2px';
    removeBtn.style.right = '2px';
    removeBtn.style.width = '16px';
    removeBtn.style.height = '16px';
    removeBtn.style.borderRadius = '50%';
    removeBtn.style.background = 'rgba(0,0,0,0.6)';
    removeBtn.style.color = '#fff';
    removeBtn.style.border = 'none';
    removeBtn.style.fontSize = '12px';
    removeBtn.style.display = 'flex';
    removeBtn.style.alignItems = 'center';
    removeBtn.style.justifyContent = 'center';
    removeBtn.style.cursor = 'pointer';
    
    removeBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      fileArrayRef.splice(index, 1);
      renderPreviews(fileArrayRef, containerId, fileArrayRef, inputId);
    };
    
    wrapper.appendChild(removeBtn);
    container.appendChild(wrapper);
  });
}

// Attachment Management System for Frost Chat
export function initAttachments() {
  const MAX_ATTACHMENTS = 5;

  function setupAttachment(buttonSelector: string, inputId: string, containerId: string, fileArrayRef: File[]) {
    const btns = document.querySelectorAll(buttonSelector);
    const input = document.getElementById(inputId) as HTMLInputElement;
    if (!input || btns.length === 0) return;

    btns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        input.click();
      });
    });

    input.addEventListener('change', (e: Event) => {
      const target = e.target as HTMLInputElement;
      if (!target.files) return;
      
      for (let i = 0; i < target.files.length; i++) {
        fileArrayRef.push(target.files[i]);
      }
      
      if (fileArrayRef.length > MAX_ATTACHMENTS) {
        fileArrayRef.splice(MAX_ATTACHMENTS);
        alert("Only 5 attachments maximum you can upload.");
      }
      
      renderPreviews(fileArrayRef, containerId, fileArrayRef, inputId);
      target.value = '';
    });
  }

  setupAttachment('.chat-input-wrapper .chat-actions-left button[aria-label="Add attachment"]', 'main-chat-file-input', 'main-chat-attachments-preview', mainChatFiles);
  setupAttachment('.split-chat-actions-left button[aria-label="Add attachment"]', 'split-chat-file-input', 'split-chat-attachments-preview', splitChatFiles);

  const homeChatInput = document.querySelector('.chat-input') as HTMLTextAreaElement;
  homeChatInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && homeChatInput.value.trim()) {
      mainChatFiles.length = 0;
      renderPreviews(mainChatFiles, 'main-chat-attachments-preview', mainChatFiles, 'main-chat-file-input');
    }
  });

  const splitChatTextarea = document.getElementById('agent-chat-textarea') as HTMLTextAreaElement;
  splitChatTextarea?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && splitChatTextarea.value.trim()) {
      splitChatFiles.length = 0;
      renderPreviews(splitChatFiles, 'split-chat-attachments-preview', splitChatFiles, 'split-chat-file-input');
    }
  });

  const splitChatSendBtn = document.getElementById('agent-chat-send-btn');
  splitChatSendBtn?.addEventListener('click', () => {
    if (splitChatTextarea && splitChatTextarea.value.trim()) {
      splitChatFiles.length = 0;
      renderPreviews(splitChatFiles, 'split-chat-attachments-preview', splitChatFiles, 'split-chat-file-input');
    }
  });
}
