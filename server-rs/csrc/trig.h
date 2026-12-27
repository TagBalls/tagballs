/* Forced into every C file of the build (build.rs, -include): the system's math.h first, then the float trig and
   musl's helpers renamed to the musl copies in csrc/musl (tb_musl_*), so the build calls the same functions as
   tb2.wasm does. Defined on the command line instead (-Dsinf=...), the names broke glibc 2.44's math.h under gcc 15,
   whose declarations they rewrote. */
#ifndef TB_TRIG_H
#define TB_TRIG_H
#include <math.h>
float tb_musl_sinf(float);
float tb_musl_cosf(float);
float tb_musl_atan2f(float, float);
float tb_musl_atanf(float);
#define sinf tb_musl_sinf
#define cosf tb_musl_cosf
#define atan2f tb_musl_atan2f
#define atanf tb_musl_atanf
#ifdef TB_MUSL_INTERNALS
#define __sindf tb_musl___sindf
#define __cosdf tb_musl___cosdf
#define __rem_pio2f tb_musl___rem_pio2f
#define __rem_pio2_large tb_musl___rem_pio2_large
#endif
#endif
