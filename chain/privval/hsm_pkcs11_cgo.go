//go:build (linux || darwin) && cgo && pkcs11

package privval

/*
#cgo LDFLAGS: -ldl
#include <dlfcn.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

typedef unsigned long CK_ULONG;
typedef CK_ULONG CK_RV;
typedef CK_ULONG CK_SLOT_ID;
typedef CK_ULONG CK_SESSION_HANDLE;
typedef CK_ULONG CK_OBJECT_HANDLE;
typedef CK_ULONG CK_OBJECT_CLASS;
typedef CK_ULONG CK_KEY_TYPE;
typedef CK_ULONG CK_ATTRIBUTE_TYPE;
typedef CK_ULONG CK_MECHANISM_TYPE;
typedef CK_ULONG CK_USER_TYPE;
typedef CK_ULONG CK_FLAGS;
typedef unsigned char CK_BYTE;
typedef unsigned char CK_BBOOL;
typedef void* CK_VOID_PTR;

#define CKR_OK 0x00000000UL
#define CKF_SERIAL_SESSION 0x00000004UL
#define CKU_USER 1UL
#define CKA_CLASS 0x00000000UL
#define CKA_KEY_TYPE 0x00000100UL
#define CKA_LABEL 0x00000003UL
#define CKA_EC_POINT 0x00000181UL
#define CKO_PUBLIC_KEY 0x00000002UL
#define CKO_PRIVATE_KEY 0x00000003UL
#define CKK_EC_EDWARDS_NATIVE 0x00000040UL
#define CKM_EDDSA_NATIVE 0x00001057UL

typedef struct {
	CK_BYTE major;
	CK_BYTE minor;
} CK_VERSION;

typedef struct {
	CK_ATTRIBUTE_TYPE type;
	CK_VOID_PTR pValue;
	CK_ULONG ulValueLen;
} CK_ATTRIBUTE;

typedef struct {
	CK_MECHANISM_TYPE mechanism;
	CK_VOID_PTR pParameter;
	CK_ULONG ulParameterLen;
} CK_MECHANISM;

typedef struct {
	CK_VERSION version;
	CK_RV (*C_Initialize)(CK_VOID_PTR);
	CK_RV (*C_Finalize)(CK_VOID_PTR);
	void* C_GetInfo;
	void* C_GetFunctionList;
	void* C_GetSlotList;
	void* C_GetSlotInfo;
	void* C_GetTokenInfo;
	void* C_GetMechanismList;
	void* C_GetMechanismInfo;
	void* C_InitToken;
	void* C_InitPIN;
	void* C_SetPIN;
	CK_RV (*C_OpenSession)(CK_SLOT_ID, CK_FLAGS, CK_VOID_PTR, CK_VOID_PTR, CK_SESSION_HANDLE*);
	CK_RV (*C_CloseSession)(CK_SESSION_HANDLE);
	void* C_CloseAllSessions;
	void* C_GetSessionInfo;
	void* C_GetOperationState;
	void* C_SetOperationState;
	CK_RV (*C_Login)(CK_SESSION_HANDLE, CK_USER_TYPE, CK_BYTE*, CK_ULONG);
	CK_RV (*C_Logout)(CK_SESSION_HANDLE);
	void* C_CreateObject;
	void* C_CopyObject;
	void* C_DestroyObject;
	void* C_GetObjectSize;
	CK_RV (*C_GetAttributeValue)(CK_SESSION_HANDLE, CK_OBJECT_HANDLE, CK_ATTRIBUTE*, CK_ULONG);
	void* C_SetAttributeValue;
	CK_RV (*C_FindObjectsInit)(CK_SESSION_HANDLE, CK_ATTRIBUTE*, CK_ULONG);
	CK_RV (*C_FindObjects)(CK_SESSION_HANDLE, CK_OBJECT_HANDLE*, CK_ULONG, CK_ULONG*);
	CK_RV (*C_FindObjectsFinal)(CK_SESSION_HANDLE);
	void* C_EncryptInit;
	void* C_Encrypt;
	void* C_EncryptUpdate;
	void* C_EncryptFinal;
	void* C_DecryptInit;
	void* C_Decrypt;
	void* C_DecryptUpdate;
	void* C_DecryptFinal;
	void* C_DigestInit;
	void* C_Digest;
	void* C_DigestUpdate;
	void* C_DigestKey;
	void* C_DigestFinal;
	CK_RV (*C_SignInit)(CK_SESSION_HANDLE, CK_MECHANISM*, CK_OBJECT_HANDLE);
	CK_RV (*C_Sign)(CK_SESSION_HANDLE, CK_BYTE*, CK_ULONG, CK_BYTE*, CK_ULONG*);
} SOVRA_CK_FUNCTION_LIST;

typedef CK_RV (*CK_C_GetFunctionList_fn)(SOVRA_CK_FUNCTION_LIST**);

static int sovra_p11_open(
	const char* lib_path,
	CK_SLOT_ID slot_id,
	const char* pin,
	const char* key_label,
	void** out_dl,
	SOVRA_CK_FUNCTION_LIST** out_fns,
	CK_SESSION_HANDLE* out_sess,
	CK_OBJECT_HANDLE* out_priv,
	CK_BYTE* out_pub32,
	int* out_has_pub,
	CK_RV* out_rv
) {
	void* handle = dlopen(lib_path, RTLD_NOW | RTLD_LOCAL);
	if (!handle) return -1;
	CK_C_GetFunctionList_fn get_fns = (CK_C_GetFunctionList_fn)dlsym(handle, "C_GetFunctionList");
	if (!get_fns) { dlclose(handle); return -2; }

	SOVRA_CK_FUNCTION_LIST* fns = NULL;
	CK_RV rv = get_fns(&fns);
	if (rv != CKR_OK || !fns) { *out_rv = rv; dlclose(handle); return -3; }

	rv = fns->C_Initialize(NULL);
	if (rv != CKR_OK && rv != 0x00000191UL) { *out_rv = rv; dlclose(handle); return -4; }

	CK_SESSION_HANDLE sess = 0;
	rv = fns->C_OpenSession(slot_id, CKF_SERIAL_SESSION, NULL, NULL, &sess);
	if (rv != CKR_OK) { *out_rv = rv; dlclose(handle); return -5; }

	if (pin && pin[0] != '\0') {
		rv = fns->C_Login(sess, CKU_USER, (CK_BYTE*)pin, (CK_ULONG)strlen(pin));
		if (rv != CKR_OK && rv != 0x00000100UL) {
			fns->C_CloseSession(sess);
			*out_rv = rv;
			dlclose(handle);
			return -6;
		}
	}

	CK_OBJECT_CLASS priv_cls = CKO_PRIVATE_KEY;
	CK_KEY_TYPE key_type = CKK_EC_EDWARDS_NATIVE;
	CK_ATTRIBUTE tpl[3];
	tpl[0].type = CKA_CLASS; tpl[0].pValue = &priv_cls; tpl[0].ulValueLen = sizeof(priv_cls);
	tpl[1].type = CKA_KEY_TYPE; tpl[1].pValue = &key_type; tpl[1].ulValueLen = sizeof(key_type);
	CK_ULONG tpl_len = 2;
	if (key_label && key_label[0] != '\0') {
		tpl[2].type = CKA_LABEL; tpl[2].pValue = (void*)key_label; tpl[2].ulValueLen = (CK_ULONG)strlen(key_label);
		tpl_len = 3;
	}
	rv = fns->C_FindObjectsInit(sess, tpl, tpl_len);
	if (rv != CKR_OK) { fns->C_CloseSession(sess); *out_rv = rv; dlclose(handle); return -7; }
	CK_OBJECT_HANDLE obj = 0;
	CK_ULONG found = 0;
	rv = fns->C_FindObjects(sess, &obj, 1, &found);
	fns->C_FindObjectsFinal(sess);
	if (rv != CKR_OK || found == 0) { fns->C_CloseSession(sess); *out_rv = rv; dlclose(handle); return -8; }

	*out_has_pub = 0;
	if (key_label && key_label[0] != '\0') {
		CK_OBJECT_CLASS pub_cls = CKO_PUBLIC_KEY;
		CK_ATTRIBUTE ptpl[3] = {
			{ CKA_CLASS, &pub_cls, sizeof(pub_cls) },
			{ CKA_KEY_TYPE, &key_type, sizeof(key_type) },
			{ CKA_LABEL, (void*)key_label, (CK_ULONG)strlen(key_label) },
		};
		if (fns->C_FindObjectsInit(sess, ptpl, 3) == CKR_OK) {
			CK_OBJECT_HANDLE pobj = 0; CK_ULONG pfound = 0;
			if (fns->C_FindObjects(sess, &pobj, 1, &pfound) == CKR_OK && pfound > 0) {
				CK_BYTE ec_buf[64];
				CK_ATTRIBUTE attr = { CKA_EC_POINT, ec_buf, sizeof(ec_buf) };
				if (fns->C_GetAttributeValue(sess, pobj, &attr, 1) == CKR_OK) {
					if (attr.ulValueLen == 34 && ec_buf[0] == 0x04 && ec_buf[1] == 0x20) {
						memcpy(out_pub32, ec_buf + 2, 32);
						*out_has_pub = 1;
					} else if (attr.ulValueLen == 32) {
						memcpy(out_pub32, ec_buf, 32);
						*out_has_pub = 1;
					}
				}
			}
			fns->C_FindObjectsFinal(sess);
		}
	}

	*out_dl = handle;
	*out_fns = fns;
	*out_sess = sess;
	*out_priv = obj;
	*out_rv = CKR_OK;
	return 0;
}

static CK_RV sovra_p11_sign(
	SOVRA_CK_FUNCTION_LIST* fns,
	CK_SESSION_HANDLE sess,
	CK_OBJECT_HANDLE key,
	const CK_BYTE* data,
	CK_ULONG data_len,
	CK_BYTE* out_sig64,
	CK_ULONG* out_sig_len
) {
	CK_MECHANISM mech = { CKM_EDDSA_NATIVE, NULL, 0 };
	CK_RV rv = fns->C_SignInit(sess, &mech, key);
	if (rv != CKR_OK) return rv;
	return fns->C_Sign(sess, (CK_BYTE*)data, data_len, out_sig64, out_sig_len);
}
*/
import "C"

import (
	"crypto/ed25519"
	"fmt"
	"sync"
	"unsafe"
)

type cgoPKCS11Session struct {
	dl   unsafe.Pointer
	fns  *C.SOVRA_CK_FUNCTION_LIST
	sess C.CK_SESSION_HANDLE
	key  C.CK_OBJECT_HANDLE
}

type cgoPKCS11Driver struct {
	mu       sync.Mutex
	seq      uint64
	sessions map[string]*cgoPKCS11Session
}

func init() {
	RegisterPKCS11NativeDriver(&cgoPKCS11Driver{
		sessions: make(map[string]*cgoPKCS11Session),
	})
}

func (d *cgoPKCS11Driver) OpenSession(cfg PKCS11Config) (string, ed25519.PublicKey, error) {
	cLib := C.CString(cfg.LibraryPath)
	defer C.free(unsafe.Pointer(cLib))
	cPin := C.CString(cfg.UserPIN)
	defer C.free(unsafe.Pointer(cPin))
	cLabel := C.CString(cfg.KeyLabel)
	defer C.free(unsafe.Pointer(cLabel))

	var dl unsafe.Pointer
	var fns *C.SOVRA_CK_FUNCTION_LIST
	var sess C.CK_SESSION_HANDLE
	var priv C.CK_OBJECT_HANDLE
	var pubBuf [32]C.CK_BYTE
	var hasPub C.int
	var rv C.CK_RV

	rc := C.sovra_p11_open(
		cLib,
		C.CK_SLOT_ID(cfg.SlotID),
		cPin,
		cLabel,
		&dl,
		&fns,
		&sess,
		&priv,
		&pubBuf[0],
		&hasPub,
		&rv,
	)
	if rc != 0 {
		return "", nil, fmt.Errorf("pkcs11 open failed (code=%d rv=0x%x)", int(rc), uint64(rv))
	}

	var pub ed25519.PublicKey
	if hasPub != 0 {
		pub = C.GoBytes(unsafe.Pointer(&pubBuf[0]), 32)
	}

	d.mu.Lock()
	d.seq++
	id := fmt.Sprintf("p11_sess_%d", d.seq)
	d.sessions[id] = &cgoPKCS11Session{dl: dl, fns: fns, sess: sess, key: priv}
	d.mu.Unlock()
	return id, pub, nil
}

func (d *cgoPKCS11Driver) Sign(sessionID string, data []byte) ([]byte, error) {
	d.mu.Lock()
	s, ok := d.sessions[sessionID]
	d.mu.Unlock()
	if !ok {
		return nil, fmt.Errorf("unknown pkcs11 session %s", sessionID)
	}

	var dataPtr *C.CK_BYTE
	if len(data) > 0 {
		dataPtr = (*C.CK_BYTE)(unsafe.Pointer(&data[0]))
	}
	var sigBuf [64]C.CK_BYTE
	sigLen := C.CK_ULONG(len(sigBuf))
	rv := C.sovra_p11_sign(s.fns, s.sess, s.key, dataPtr, C.CK_ULONG(len(data)), &sigBuf[0], &sigLen)
	if rv != C.CKR_OK {
		return nil, fmt.Errorf("C_Sign failed with CK_RV=0x%x", uint64(rv))
	}
	return C.GoBytes(unsafe.Pointer(&sigBuf[0]), C.int(sigLen)), nil
}

func (d *cgoPKCS11Driver) CloseSession(sessionID string) error {
	d.mu.Lock()
	s, ok := d.sessions[sessionID]
	if ok {
		delete(d.sessions, sessionID)
	}
	d.mu.Unlock()
	if !ok {
		return nil
	}
	_ = s.fns.C_CloseSession(s.sess)
	_ = C.dlclose(s.dl)
	return nil
}
