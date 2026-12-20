import {expect,test} from 'vitest';
import {errorMessage,toError} from '../src/errors';

test('구조화된 API 오류를 코드와 경로가 있는 Error로 변환한다',()=>{
 const error=toError({code:'password_required',path:'C:\\docs\\secret.pdf'});
 expect(error).toBeInstanceOf(Error);
 expect(error.code).toBe('password_required');
 expect(error.path).toBe('C:\\docs\\secret.pdf');
 expect(error.message).toBe('암호가 필요한 PDF입니다.');
});

test('문자열·객체 메시지·일반 값을 오류 메시지로 정규화한다',()=>{
 expect(errorMessage('파일을 열지 못했습니다.')).toBe('파일을 열지 못했습니다.');
 expect(errorMessage({code:'message',message:'문서 권한이 없습니다.'})).toBe('문서 권한이 없습니다.');
 expect(errorMessage(new Error('이미 오류'))).toBe('이미 오류');
 expect(toError({code:'password_incorrect',path:'a.pdf'}).message).toBe('암호가 올바르지 않습니다.');
});
