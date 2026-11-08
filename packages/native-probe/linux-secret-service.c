/* Disposable Secret Service fault boundary. No stored secret or host keyring. */
#include <gio/gio.h>
#include <stdio.h>
#include <string.h>

static const char *xml =
    "<node><interface name='org.freedesktop.Secret.Service'>"
    "<method name='SearchItems'><arg type='a{ss}' direction='in'/>"
    "<arg type='ao' direction='out'/><arg type='ao' direction='out'/></method>"
    "<method name='OpenSession'><arg type='s' direction='in'/>"
    "<arg type='v' direction='in'/><arg type='v' direction='out'/>"
    "<arg type='o' direction='out'/></method>"
    "<property name='Collections' type='ao' access='read'/>"
    "</interface></node>";

static void method(GDBusConnection *connection, const char *sender, const char *path,
    const char *interface, const char *name, GVariant *parameters,
    GDBusMethodInvocation *invocation, gpointer data) {
    (void)connection; (void)sender; (void)path; (void)interface; (void)parameters;
    if (strcmp(name, "SearchItems") && strcmp(name, "OpenSession")) {
        g_dbus_method_invocation_return_error(invocation, G_DBUS_ERROR,
            G_DBUS_ERROR_UNKNOWN_METHOD, "Unknown fixture operation");
        return;
    }
    puts("request-observed"); fflush(stdout);
    if (!strcmp(data, "denied")) {
        g_dbus_method_invocation_return_error(invocation, G_DBUS_ERROR,
            G_DBUS_ERROR_ACCESS_DENIED, "Synthetic native denial");
    }
    /* Stalled calls remain unanswered until the owner terminates this process. */
}

static GVariant *property(GDBusConnection *connection, const char *sender,
    const char *path, const char *interface, const char *name, GError **error, gpointer data) {
    (void)connection; (void)sender; (void)path; (void)interface;
    (void)name; (void)error; (void)data;
    return g_variant_new_objv(NULL, 0);
}

int main(int argc, char **argv) {
    if (argc != 2 || (strcmp(argv[1], "stalled") && strcmp(argv[1], "denied"))) return 2;
    GError *error = NULL;
    GDBusConnection *connection = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, &error);
    if (error || !connection) return 3;
    GVariant *reply = g_dbus_connection_call_sync(connection, "org.freedesktop.DBus",
        "/org/freedesktop/DBus", "org.freedesktop.DBus", "RequestName",
        g_variant_new("(su)", "org.freedesktop.secrets", 4u), G_VARIANT_TYPE("(u)"),
        G_DBUS_CALL_FLAGS_NONE, 2000, NULL, &error);
    if (error || !reply) return 4;
    guint32 ownership = 0;
    g_variant_get(reply, "(u)", &ownership); g_variant_unref(reply);
    if (ownership != 1) return 5;
    GDBusNodeInfo *info = g_dbus_node_info_new_for_xml(xml, &error);
    if (error || !info) return 6;
    GDBusInterfaceVTable table = { .method_call = method, .get_property = property };
    guint registration = g_dbus_connection_register_object(connection,
        "/org/freedesktop/secrets", info->interfaces[0], &table, argv[1], NULL, &error);
    if (error || !registration) return 7;
    puts("ready"); fflush(stdout);
    GMainLoop *loop = g_main_loop_new(NULL, FALSE);
    g_main_loop_run(loop);
    return 8;
}
