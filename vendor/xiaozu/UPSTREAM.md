Vendored from [Xiaozu](https://github.com/jamesliuai/xiaozu-xiangqi), revision
`6c507e0087ac4449ca6ee995a366b49a5d525e81` (MIT; see `LICENSE`). This subset
includes the board encoding and NumPy inference. The local loader passes
validated arrays to `NumpyNet.from_weights`; the inference math is unchanged.
