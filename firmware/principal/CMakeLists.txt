idf_component_register(
    SRCS "main.c"
    INCLUDE_DIRS "." "../comun" "../sensores" "../perfiles"
    REQUIRES comun sensores json
)
