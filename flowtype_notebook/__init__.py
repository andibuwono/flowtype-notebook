"""FlowType Notebook package with its server-local private-word vault."""
__version__ = "0.2.1"


def _jupyter_server_extension_points():
    return [{"module": "flowtype_notebook"}]


def _load_jupyter_server_extension(server_app):
    from .server import _load_jupyter_server_extension as load

    load(server_app)
