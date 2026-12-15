#include <windows.h>

__declspec(dllexport) HRESULT WINAPI CoCreateFreeThreadedMarshaler(
    LPUNKNOWN punkOuter,
    LPUNKNOWN *ppunkMarshal)
{
    HMODULE hOle32 = LoadLibraryA("ole32.dll");
    if (!hOle32) return E_FAIL;
    typedef HRESULT (WINAPI *Fn)(LPUNKNOWN, LPUNKNOWN *);
    Fn fn = (Fn)GetProcAddress(hOle32, "CoCreateFreeThreadedMarshaler");
    return fn ? fn(punkOuter, ppunkMarshal) : E_NOTIMPL;
}