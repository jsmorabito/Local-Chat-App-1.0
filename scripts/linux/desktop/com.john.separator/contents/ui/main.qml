import QtQuick
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.plasma.plasmoid

PlasmoidItem {
    preferredRepresentation: fullRepresentation
    fullRepresentation: Item {
        Layout.minimumWidth: 13
        Layout.maximumWidth: 13
        Rectangle {
            anchors.centerIn: parent
            width: 1
            height: Math.round(parent.height * 0.7)
            color: Kirigami.Theme.textColor
            opacity: 0.35
        }
    }
}
