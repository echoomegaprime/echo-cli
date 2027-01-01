// Lyra's embed (lyra-inject.js) starts with the page, and the server tells it to stand down unless the owner is signed in.
// Signing in does not reload the page, so this wakes the embed when the owner arrives. Its off switch stays respected.
(()=>{
 window.addEventListener('echo-account-changed',()=>queueMicrotask(()=>{
  if(window.EchoPrimeWorkspace?.session?.ownerAccess!==true)return;
  try{if(localStorage.getItem('lyra-inject-off')==='1')return;}catch{return;}
  window.LyraInject?.revive();
 }));
})();
