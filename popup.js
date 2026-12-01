document.getElementById('open').addEventListener('click', async () => {
  const status = document.getElementById('status');
  try {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id || !tab.url?.startsWith('https://chatgpt.com/')) throw Error('Open chatgpt.com first.');
    await chrome.tabs.sendMessage(tab.id,{type:'CBM_TOGGLE'});
    window.close();
  } catch(e) { status.textContent = e.message.includes('Receiving end') ? 'Reload your ChatGPT tab, then try again.' : e.message; }
});
