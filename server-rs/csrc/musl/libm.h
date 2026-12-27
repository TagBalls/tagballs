/* Minimal stand-in for musl's internal libm.h: just what sinf, cosf, atan2f and their helpers use. These musl
   sources (MIT, musl 1.2.5, see COPYRIGHT) are the same float trig Emscripten's libc puts in tb2.wasm, so tb2.c's
   angle conversions (rotOf, angleOf) give the same bits natively. Built with the tb_musl_ prefix (build.rs). */
#ifndef TB_MUSL_LIBM_H
#define TB_MUSL_LIBM_H
#include <stdint.h>
#include <float.h>
#include <math.h>
#define predict_false(x) __builtin_expect(x, 0)
#define FORCE_EVAL(x) do { volatile __typeof__(x) __v = (x); (void)__v; } while (0)
#define GET_FLOAT_WORD(w, d) do { union { float f; uint32_t i; } __u; __u.f = (d); (w) = __u.i; } while (0)
#define SET_FLOAT_WORD(d, w) do { union { float f; uint32_t i; } __u; __u.i = (w); (d) = __u.f; } while (0)
#ifndef M_PI_2
#define M_PI_2 1.57079632679489661923
#endif
float __sindf(double);
float __cosdf(double);
int __rem_pio2f(float, double *);
int __rem_pio2_large(double *, double *, int, int, int);
#endif
