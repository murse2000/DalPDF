let dialog: HTMLDialogElement | null = null;

function ensureDialog(): HTMLDialogElement {
 if (dialog?.isConnected) return dialog;
 dialog = document.createElement('dialog');
 dialog.id = 'password-dialog';
 dialog.className = 'password-dialog';
 dialog.innerHTML = '<form method="dialog"><h2>암호가 걸린 PDF</h2><p class="password-file" id="password-filename"></p><p class="password-hint">이 PDF를 열려면 암호를 입력하세요.</p><label>암호<input id="password-input" type="password" autocomplete="off" aria-describedby="password-error" required></label><p id="password-error" class="password-error" role="alert" hidden></p><div class="dialog-actions"><button id="password-cancel" type="button">취소</button><button id="password-submit" type="submit" value="ok" class="primary">열기</button></div></form>';
 document.body.append(dialog);
 dialog.querySelector<HTMLButtonElement>('#password-cancel')!.onclick = () => dialog!.close('cancel');
 return dialog;
}

export function askPassword(filename: string, incorrect: boolean): Promise<string | null> {
 const target = ensureDialog();
 const input = target.querySelector<HTMLInputElement>('#password-input')!;
 const error = target.querySelector<HTMLElement>('#password-error')!;
 target.querySelector<HTMLElement>('#password-filename')!.textContent = filename;
 error.textContent = incorrect ? '암호가 올바르지 않습니다. 다시 입력해 주세요.' : '';
 error.hidden = !incorrect;
 if (incorrect) input.setAttribute('aria-invalid', 'true');
 else input.removeAttribute('aria-invalid');
 input.value = '';
 target.returnValue = '';
 return new Promise(resolve => {
  target.onclose = () => {
   const value = target.returnValue === 'ok' ? input.value : null;
   input.value = '';
   input.removeAttribute('aria-invalid');
   resolve(value);
  };
  target.showModal();
  input.focus();
 });
}
