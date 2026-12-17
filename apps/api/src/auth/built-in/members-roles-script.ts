/**
 * The role selector of the members page, in the same script block as `membersScript`. It offers
 * only what Better Auth allows: an admin cannot make or unmake an owner, and the last owner cannot
 * be demoted. The server refuses the same changes if the page is bypassed.
 */
export const rolesScript = `        var assignableRoles = ['member', 'admin', 'owner'];

        function ownerCount() {
          return state.members.filter(function (item) {
            return isOwnerRole(item.role);
          }).length;
        }

        function canChangeRole(member) {
          if (!isAdminRole(state.role) || assignableRoles.indexOf(member.role) === -1) return false;
          if (!isOwnerRole(member.role)) return true;
          return isOwnerRole(state.role) && ownerCount() > 1;
        }

        function roleControl(member) {
          if (!canChangeRole(member)) return document.createTextNode(roleLabel(member.role));
          var select = document.createElement('select');
          select.setAttribute('aria-label', 'Role of ' + memberLabel(member));
          assignableRoles.forEach(function (name) {
            if (name === 'owner' && !isOwnerRole(state.role)) return;
            var option = document.createElement('option');
            option.value = name;
            option.textContent = name;
            select.appendChild(option);
          });
          select.value = member.role;
          select.addEventListener('change', function () {
            changeRole(member, select);
          });
          return select;
        }

        async function changeRole(member, select) {
          var role = select.value;
          select.disabled = true;
          setStatus('Changing the role…', '');
          var result = await post('/api/auth/organization/update-member-role', {
            memberId: member.id,
            role: role,
            organizationId: state.organizationId
          });
          if (result.ok) {
            await loadOrganization('Changed the role of ' + memberLabel(member) + ' to ' + role + '.');
            return;
          }
          select.value = member.role;
          select.disabled = false;
          failure(result);
        }`;
